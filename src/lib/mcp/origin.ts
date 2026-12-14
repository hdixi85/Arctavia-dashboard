/** A nyilvános cím (az OAuth-leírókban és a 401-es válaszban ez szerepel). Sorrend: PUBLIC_BASE_URL, APP_URL, RENDER_EXTERNAL_URL, majd a kérés fejlécei (ugyanaz, mint a Gmail-visszahívásnál). */
export function publicOrigin(req: Request): string {
  for (const v of [process.env.PUBLIC_BASE_URL, process.env.APP_URL, process.env.RENDER_EXTERNAL_URL]) {   // a Render a RENDER_EXTERNAL_URL-t magától beállítja
    const env = v?.trim().replace(/\/+$/, '');
    if (env && /^https?:\/\/[^/]+$/.test(env)) return env;
  }
  const u = new URL(req.url);
  const host = req.headers.get('x-forwarded-host')?.split(',')[0].trim() || req.headers.get('host') || u.host;
  const proto = req.headers.get('x-forwarded-proto')?.split(',')[0].trim() || u.protocol.replace(':', '');
  return `${proto === 'http' && !/^(localhost|127\.0\.0\.1)(:|$)/.test(host) ? 'https' : proto}://${host}`;
}
export const mcpResource = (origin: string) => `${origin}/api/mcp`;
export const resourceMetadataUrl = (origin: string) => `${origin}/.well-known/oauth-protected-resource/api/mcp`;

export function protectedResourceMetadata(origin: string) {
  return { resource: mcpResource(origin), authorization_servers: [origin], bearer_methods_supported: ['header'], scopes_supported: ['olvasas'], resource_name: 'Arctavia Desk' };
}
export function authorizationServerMetadata(origin: string) {
  return {
    issuer: origin,
    authorization_endpoint: `${origin}/oauth/authorize`,
    token_endpoint: `${origin}/api/oauth/token`,
    registration_endpoint: `${origin}/api/oauth/register`,
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none'],
    scopes_supported: ['olvasas'],
  };
}
export const noStore = { 'Cache-Control': 'no-store', Pragma: 'no-cache' };
