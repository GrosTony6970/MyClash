import { OpsRunnerClient, type OpsRunnerClientOptions } from '../admin/ops-runner-client';
import type { OpsAgentTraceReader } from '../admin/runtime-health/agent-trace-reader';
import { maskServerLogins, maskServerState, type AgentServerDto } from './mask-server';

/**
 * The server under the containers, for the ops dashboard's Server page and the morning email (slice
 * 9), from the ops runner (`infra/ops-runner/host-server.mjs`). The two halves fail apart, and the
 * route answers 200 with what was read. Whether the operator was already told of a sign-in is the
 * 5-minute check's (`workers/sign-in-watch.ts`); when that is not known, he was not.
 */
export class AgentServerService {
  private readonly ops: OpsRunnerClient;

  constructor(
    private readonly traces: Pick<OpsAgentTraceReader, 'readSignIns'>,
    options: OpsRunnerClientOptions = {},
  ) {
    this.ops = new OpsRunnerClient(options);
  }

  async read(now: Date = new Date()): Promise<AgentServerDto> {
    const half = (route: string) => this.ops.get<unknown>(route).catch(() => null);
    // One after the other: the search through the log would count in the processor's figure.
    const state = await half('/server-state');
    const [logins, told] = await Promise.all([half('/server-logins'), this.traces.readSignIns()]);
    return {
      generatedAt: now.toISOString(),
      state: maskServerState(state),
      logins: maskServerLogins(logins, told.read === 'ok' ? told.state : {}, now),
    };
  }
}
