import { OpsRunnerClient, type OpsRunnerClientOptions } from '../admin/ops-runner-client';
import type { OpsAgentTraceReader } from '../admin/runtime-health/agent-trace-reader';
import { maskTraffic, type AgentTrafficDto } from './mask-traffic';

/**
 * How busy MyClash was and whether the server coped, for the ops dashboard's Web traffic page (slice
 * 8), from the ops runner (`infra/ops-runner/traffic.mjs`). A runner that does not answer is `failed`,
 * with a 200. Whether the operator was already told of a strain is the 5-minute check's
 * (`workers/traffic-watch.ts`); when that is not known, he was not.
 */
export class AgentTrafficService {
  private readonly ops: OpsRunnerClient;

  constructor(
    private readonly traces: Pick<OpsAgentTraceReader, 'readTraffic'>,
    options: OpsRunnerClientOptions = {},
  ) {
    this.ops = new OpsRunnerClient(options);
  }

  async read(now: Date = new Date()): Promise<AgentTrafficDto> {
    const [answer, told] = await Promise.all([
      this.ops.get<unknown>('/traffic').catch(() => null),
      this.traces.readTraffic(),
    ]);
    return maskTraffic(answer, told.read === 'ok' ? told.state : {}, now);
  }
}
