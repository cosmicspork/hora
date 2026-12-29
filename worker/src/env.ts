declare global {
  namespace Cloudflare {
    interface Env {
      DB: D1Database;
      /** The built page. Read only past the Access check. */
      ASSETS: Fetcher;
      HOST: string;
      /** <team>.cloudflareaccess.com */
      ACCESS_TEAM_DOMAIN: string;
      /** Application Audience (AUD) tag of the Access application */
      ACCESS_AUD: string;
      /** Author names for Access service tokens, by client id. */
      AGENTS: Record<string, string>;
    }
  }
}

export type Env = Cloudflare.Env;
