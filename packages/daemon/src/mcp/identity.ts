import type { RequestHandlerExtra } from '@modelcontextprotocol/sdk/shared/protocol.js';
import type { ServerNotification, ServerRequest } from '@modelcontextprotocol/sdk/types.js';
import { SESSION_HEADER, sidSchema } from '@augdeck/shared';
import type { SessionRegistryLike } from '../seams.js';

export type ToolExtra = RequestHandlerExtra<ServerRequest, ServerNotification>;

export type SessionResolution = { ok: true; sid: string } | { ok: false; message: string };

/**
 * Session identity is per request (C3): the header the plugin expands from AUGDECK_SESSION.
 * A session the daemon does not know cannot receive UI, so it is rejected like a missing header.
 */
export function resolveSession(extra: ToolExtra, registry: SessionRegistryLike): SessionResolution {
  const raw = extra.requestInfo?.headers[SESSION_HEADER];
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (value === undefined || value === '') {
    return { ok: false, message: `missing ${SESSION_HEADER} header: augdeck cannot tell which session called` };
  }
  const parsed = sidSchema.safeParse(value);
  if (!parsed.success) {
    return { ok: false, message: `invalid ${SESSION_HEADER} header value` };
  }
  if (!registry.get(parsed.data)) {
    return { ok: false, message: `unknown augdeck session ${parsed.data}: this terminal is not tracked by the augdeck` };
  }
  return { ok: true, sid: parsed.data };
}
