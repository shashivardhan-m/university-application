declare namespace Cloudflare {
  interface Env {
    DB?: D1Database;
    BUCKET?: R2Bucket;
    /** Set to "true" only within the authorized ChatGPT Sites hosting boundary. */
    ADMITPILOT_TRUST_SITES_AUTH?: string;
  }
}
