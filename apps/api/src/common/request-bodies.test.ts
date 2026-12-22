/**
 * The global pipe (`ZodOrClassValidationPipe`) validates a body only when its parameter is typed
 * with a Zod DTO class. A body typed inline (`{ name: string }`), as an interface or as `unknown`
 * passed through untouched: "rename a Pool" with a number as the name answered 500, before the
 * caller was even checked (old-code review finding B2). Ten handlers took such a body.
 *
 * So the rule is read from the source, over every controller: each `@Body()` parameter is typed
 * with a class built by `createZodDto`. Vitest compiles with esbuild, which emits no decorator
 * metadata, so the parameter's type is read with the TypeScript parser, not at run time.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { LinkEventTournamentsDto } from '../modules/leagues/dto/leagues.dto';
import { VoidMatchDto } from '../modules/matches/dto/matches.dto';
import { RenamePoolDto, ReschedulePoolDto, SetPoolLiceDto } from '../modules/phases/dto/phases.dto';
import { GenerateProgrammeDto } from '../modules/programme/dto/programme.dto';
import { ApplyRefereePlanDto } from '../modules/referees/assignment-board.controller';
import { LockRefereeAssignmentsDto } from '../modules/referees/auto-assign.controller';
import { ReorderWaitlistDto } from '../modules/registrations/dto/registrations.dto';
import { ZodOrClassValidationPipe } from './zod-or-class-validation.pipe';

const SRC = join(__dirname, '..');

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts') ? [path] : [];
  });
}

const parsed = sourceFiles(SRC).map((file) => ({
  file,
  source: ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true),
}));

function eachNode(node: ts.Node, visit: (node: ts.Node) => void): void {
  visit(node);
  ts.forEachChild(node, (child) => eachNode(child, visit));
}

/** Per file, the name of every class it declares as `class X extends createZodDto(...)`. */
const zodDtosByFile = new Map<string, Set<string>>();
for (const { file, source } of parsed) {
  const names = new Set<string>();
  eachNode(source, (node) => {
    if (!ts.isClassDeclaration(node) || !node.name) return;
    const base = node.heritageClauses?.flatMap((clause) => clause.types)[0]?.expression;
    if (base && ts.isCallExpression(base) && base.expression.getText(source) === 'createZodDto') {
      names.add(node.name.text);
    }
  });
  zodDtosByFile.set(file, names);
}
const zodDtoCount = [...zodDtosByFile.values()].reduce((n, names) => n + names.size, 0);

/**
 * Why `name`, used as a type in `file`, is not a Zod DTO the pipe can see — or null when it is: a
 * class declared in the file, or brought in by a VALUE import of a relative file that declares it.
 * A type-only import passes the type checker and erases the class from the decorator metadata, so
 * the pipe would skip the body.
 */
function notAZodDto(file: string, source: ts.SourceFile, name: string): string | null {
  if (zodDtosByFile.get(file)?.has(name)) return null;
  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement)) continue;
    const bindings = statement.importClause?.namedBindings;
    if (!bindings || !ts.isNamedImports(bindings)) continue;
    const spec = bindings.elements.find((element) => element.name.text === name);
    if (!spec) continue;
    if (statement.importClause?.isTypeOnly || spec.isTypeOnly) return 'a type-only import';
    const from = (statement.moduleSpecifier as ts.StringLiteral).text;
    if (!from.startsWith('.')) return `imported from ${from}`;
    const target = join(dirname(file), `${from}.ts`);
    const imported = spec.propertyName?.text ?? name;
    return zodDtosByFile.get(target)?.has(imported) ? null : `not a Zod DTO of ${from}`;
  }
  return 'not a Zod DTO class';
}

/** Every `@Body(...)` parameter of a controller: where it is, and the type it is written with. */
const bodies = parsed
  .filter(({ file }) => file.endsWith('.controller.ts'))
  .flatMap(({ file, source }) => {
    const found: Array<{ where: string; type: string; fault: string | null }> = [];
    eachNode(source, (node) => {
      if (!ts.isParameter(node)) return;
      const isBody = (ts.getDecorators(node) ?? []).some(
        (d) =>
          ts.isCallExpression(d.expression) && d.expression.expression.getText(source) === 'Body',
      );
      if (!isBody) return;
      const line = source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
      const type = node.type;
      found.push({
        where: `${relative(SRC, file).replace(/\\/g, '/')}:${line}`,
        type: type?.getText(source) ?? '(none)',
        fault:
          type && ts.isTypeReferenceNode(type)
            ? notAZodDto(file, source, type.typeName.getText(source))
            : 'not a class',
      });
    });
    return found;
  });

describe('every request body is a Zod DTO', () => {
  it('finds the bodies and the DTO classes, so an empty sweep cannot pass', () => {
    expect(zodDtoCount).toBeGreaterThan(250);
    expect(bodies.length).toBeGreaterThan(250);
  });

  it('types every @Body() parameter with a createZodDto class, imported as a value', () => {
    const faults = bodies.filter((body) => body.fault !== null);
    expect(faults.map((b) => `${b.where} ${b.type}: ${b.fault}`)).toEqual([]);
  });
});

describe('the ten bodies of B2, through the real global pipe', () => {
  const pipe = new ZodOrClassValidationPipe();
  const through = (metatype: unknown, value: unknown) =>
    pipe.transform(value, { type: 'body', metatype: metatype as never });
  const LICE = '00000000-0000-4000-8000-000000000001';
  const REG = '00000000-0000-4000-8000-000000000002';

  it.each([
    ['rename a Pool', RenamePoolDto, { name: 42 }, { name: ' Pool A ' }],
    ['rename a Pool, blank', RenamePoolDto, { name: '   ' }, { name: 'Pool B' }],
    ['a Pool to a piste', SetPoolLiceDto, { liceId: 'piste 2' }, { liceId: null }],
    [
      'move a Pool',
      ReschedulePoolDto,
      { liceId: LICE, startAtIso: 'tomorrow' },
      { liceId: LICE, startAtIso: '2027-03-13T09:00:00Z' },
    ],
    ['link a League group', LinkEventTournamentsDto, { groupId: 7 }, { groupId: null }],
    [
      'void a Match',
      VoidMatchDto,
      { discardDependentResults: 'yes' },
      { discardDependentResults: true },
    ],
    ['generate days', GenerateProgrammeDto, { dayIndices: ['1'] }, { dayIndices: [0, 2] }],
    ['apply a referee plan', ApplyRefereePlanDto, { planKey: 3 }, { planKey: 'plan-1' }],
    [
      'lock the referee board',
      LockRefereeAssignmentsDto,
      { confirm: true },
      { confirmedDuties: ['d-1'] },
    ],
    [
      'reorder a waitlist',
      ReorderWaitlistDto,
      { orderedRegistrationIds: 'r-1' },
      { orderedRegistrationIds: [REG] },
    ],
  ])('%s: refuses a malformed body, 400, and takes a good one', async (_story, dto, bad, good) => {
    await expect(through(dto, bad)).rejects.toMatchObject({ status: 400 });
    await expect(through(dto, good)).resolves.toBeDefined();
  });

  it('the bodies a caller may leave out still take none', async () => {
    for (const dto of [
      LinkEventTournamentsDto,
      VoidMatchDto,
      GenerateProgrammeDto,
      ApplyRefereePlanDto,
      LockRefereeAssignmentsDto,
    ]) {
      await expect(through(dto, undefined), dto.name).resolves.toEqual({});
    }
  });

  it('stores a Pool name trimmed', async () => {
    await expect(through(RenamePoolDto, { name: ' Pool A ' })).resolves.toEqual({ name: 'Pool A' });
  });
});
