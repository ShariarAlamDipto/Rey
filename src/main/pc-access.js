'use strict';

// Deliberately session-only: neither settings nor provider output can grant access.
class PcAccess {
  constructor() { this.allowed = false; this.revision = 0; }
  grant() { this.allowed = true; this.revision++; }
  revoke() { this.allowed = false; this.revision++; }
}

module.exports = { PcAccess };
