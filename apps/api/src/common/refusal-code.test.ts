import { ConflictException, HttpException, NotFoundException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { teamBoutRunningRefusal } from '../modules/teams/team-member-refusals';
import { refusalCodeOf } from './refusal-code';

describe('the code of a refusal', () => {
  it('is its code, else its reason', () => {
    expect(refusalCodeOf(new ConflictException({ code: 'a', reason: 'b' }))).toBe('a');
    expect(refusalCodeOf(new ConflictException({ reason: 'b' }))).toBe('b');
    expect(refusalCodeOf(new HttpException({ code: 'team_gone' }, 404))).toBe('team_gone');
    // A real one of the team doors: it has a reason and no code.
    expect(refusalCodeOf(teamBoutRunningRefusal())).toBe('team_bout_running');
  });

  it('is null when it has neither, and for what is no refusal of ours', () => {
    expect(refusalCodeOf(new NotFoundException('Team 1 not found'))).toBeNull();
    expect(refusalCodeOf(new HttpException('plain words', 400))).toBeNull();
    expect(refusalCodeOf(new Error('code'))).toBeNull();
    expect(refusalCodeOf(null)).toBeNull();
  });
});
