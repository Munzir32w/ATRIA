import type { Command } from '../types/index.js';

export class CommandRegistry {
  private readonly commands: Command[] = [];
  private readonly lookup = new Map<string, Command>();

  register(...commands: Command[]): this {
    for (const command of commands) {
      for (const key of [command.name, ...(command.aliases ?? [])]) {
        if (this.lookup.has(key.toLowerCase())) throw new Error(`Command/alias ganda: ${key}`);
        this.lookup.set(key.toLowerCase(), command);
      }
      this.commands.push(command);
    }
    return this;
  }

  find(name: string): Command | undefined {
    return this.lookup.get(name.toLowerCase());
  }

  all(): readonly Command[] {
    return this.commands;
  }
}
