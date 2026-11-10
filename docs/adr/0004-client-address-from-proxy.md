# 0004: Take the client address from the proxy, counting from the right

Status: accepted (v2.17)

## Context

Behind a host's proxy, the visitor's address arrives in `X-Forwarded-For`. The server used the first entry, which the visitor controls, so a new made-up value per request dodged the free limit.

## Decision

With `TRUST_PROXY=1`, the client address is the entry `TRUST_PROXY_HOPS` places from the right (default 1), the one the trusted proxy added. Too few entries, or a bad setting, fall back to the connection's own address. Without `TRUST_PROXY`, only the connection address is used.

## Consequences

If the hop count is wrong for the host, many visitors share one limit. That fails strict and visibly rather than open. A CDN in front of the host needs `TRUST_PROXY_HOPS=2`. `docs/deploy.md` section 8 step 6 checks it after deploy.
