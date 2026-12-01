// Undo/redo over whole operations. Each op knows how to apply and revert itself, and may say
// how much data it keeps alive (`cost`, e.g. ink samples), so history has a memory ceiling as
// well as a length limit: the oldest ops are forgotten first.

const MAX_OPS = 500;
const MAX_COST = 600_000; // ink samples (~100 bytes each): roughly 60 MB of undo data at most

export class History {
  constructor(onChange = () => {}, { maxOps = MAX_OPS, maxCost = MAX_COST } = {}) {
    this.done = [];
    this.undone = [];
    this.onChange = onChange;
    this.maxOps = maxOps;
    this.maxCost = maxCost;
  }

  /** Data held by the history now (both stacks). */
  get cost() { return [...this.done, ...this.undone].reduce((n, op) => n + (op.cost || 0), 0); }

  /** Records an op that has ALREADY been applied. */
  push(op) {
    this.done.push(op);
    this.undone = [];
    // Keep the newest op even if it alone is over budget: it is the one the user may undo.
    let cost = this.cost;
    while (this.done.length > 1 && (this.done.length > this.maxOps || cost > this.maxCost)) cost -= this.done.shift().cost || 0;
    this.onChange();
  }

  undo() {
    const op = this.done.pop();
    if (!op) return false;
    op.revert();
    this.undone.push(op);
    this.onChange();
    return true;
  }

  redo() {
    const op = this.undone.pop();
    if (!op) return false;
    op.apply();
    this.done.push(op);
    this.onChange();
    return true;
  }

  clear() {
    this.done = [];
    this.undone = [];
    this.onChange();
  }

  get canUndo() { return this.done.length > 0; }
  get canRedo() { return this.undone.length > 0; }
}
