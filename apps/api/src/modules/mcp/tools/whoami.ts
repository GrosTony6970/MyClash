import type { McpCaller, McpToolDeps } from '../mcp-server';
import { personEvents, type RoleWord } from './person-events';

export interface WhoAmI {
  email: string | null;
  events: { name: string; slug: string; startDate: string | null; roles: RoleWord[] }[];
}

/**
 * Who the connector signed in as, and the Events where they hold a role: the list the personal
 * space shows (`me/events`), and the Events they organise (ruling 1044). Names and slugs only,
 * never an id: a model has no use for one, and later tools take a slug.
 */
export async function whoami(caller: McpCaller, deps: McpToolDeps): Promise<WhoAmI> {
  const events = await personEvents(caller, deps);
  return {
    email: caller.email,
    events: events.map(({ event, roles }) => ({
      name: event.name,
      slug: event.slug,
      startDate: event.startDate,
      roles,
    })),
  };
}
