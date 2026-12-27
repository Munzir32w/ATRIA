import type { DatabaseSync, SQLInputValue } from 'node:sqlite';

export interface Player {
  id: string;
  name: string;
  balance: number;
  activePet: number | null;
  freeGachaUsed: number;
  lastFish: number;
  lastGacha: number;
}

export interface Catch {
  no: number;
  name: string;
  rarity: string | null;
  habitat: string | null;
  size: number | null;
  weight: number | null;
  price: number;
  url: string;
  locked: number;
}

export interface Pet {
  id: number;
  no: number;
  species: string;
  category: string | null;
  nickname: string | null;
  xp: number;
  lastFed: number;
  url: string;
}

const CATCH = 'no, name, rarity, habitat, size, weight, price, url, locked';
const PET = 'id, no, species, category, nickname, xp, last_fed AS lastFed, url';

/** Data mancing dan pet. `no` = nomor tetap per pemain, tidak pernah dipakai ulang. */
export class GameStore {
  constructor(private readonly db: DatabaseSync) {}

  private get<T>(sql: string, ...values: SQLInputValue[]): T | undefined {
    return this.db.prepare(sql).get(...values) as T | undefined;
  }
  private all<T>(sql: string, ...values: SQLInputValue[]): T[] {
    return this.db.prepare(sql).all(...values) as unknown as T[];
  }
  private run(sql: string, ...values: SQLInputValue[]) {
    return this.db.prepare(sql).run(...values);
  }
  private transaction<T>(work: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = work();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }
  private nextNo(table: 'catches' | 'player_pets', player: string): number {
    return this.get<{ n: number }>(`SELECT COALESCE(MAX(no), 0) + 1 AS n FROM ${table} WHERE player = ?`, player)!.n;
  }

  player(id: string): Player {
    this.run('INSERT OR IGNORE INTO players (id) VALUES (?)', id);
    return this.get<Player>(
      `SELECT id, name, balance, active_pet AS activePet, free_gacha_used AS freeGachaUsed,
              last_fish AS lastFish, last_gacha AS lastGacha FROM players WHERE id = ?`,
      id,
    )!;
  }
  setName(id: string, name: string): void {
    this.player(id);
    this.run('UPDATE players SET name = ? WHERE id = ?', name, id);
  }
  setCooldown(id: string, column: 'last_fish' | 'last_gacha', time: number): void {
    this.run(`UPDATE players SET ${column} = ? WHERE id = ?`, time, id);
  }
  top(): { name: string; balance: number }[] {
    return this.all('SELECT name, balance FROM players WHERE balance > 0 ORDER BY balance DESC, id LIMIT 10');
  }

  addCatch(player: string, fish: Omit<Catch, 'no' | 'locked'>, time: number): number {
    return this.transaction(() => {
      const no = this.nextNo('catches', player);
      this.run(
        'INSERT INTO catches (player, no, name, rarity, habitat, size, weight, price, url, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        player, no, fish.name, fish.rarity, fish.habitat, fish.size, fish.weight, fish.price, fish.url, time,
      );
      return no;
    });
  }
  bag(player: string, limit: number, offset: number): Catch[] {
    return this.all(`SELECT ${CATCH} FROM catches WHERE player = ? AND sold_at IS NULL ORDER BY no LIMIT ? OFFSET ?`, player, limit, offset);
  }
  bagTotals(player: string): { count: number; value: number } {
    return this.get(
      'SELECT COUNT(*) AS count, COALESCE(SUM(price), 0) AS value FROM catches WHERE player = ? AND sold_at IS NULL',
      player,
    )!;
  }
  fish(player: string, no: number): Catch | undefined {
    return this.get(`SELECT ${CATCH} FROM catches WHERE player = ? AND no = ? AND sold_at IS NULL`, player, no);
  }
  /** Menjual satu (`no`) atau semua ikan yang tidak dikunci. */
  sell(player: string, no: number | null, time: number): { count: number; total: number } {
    return this.transaction(() => {
      const where = `player = ? AND sold_at IS NULL AND locked = 0${no === null ? '' : ' AND no = ?'}`;
      const values: SQLInputValue[] = no === null ? [player] : [player, no];
      const sold = this.get<{ count: number; total: number }>(
        `SELECT COUNT(*) AS count, COALESCE(SUM(price), 0) AS total FROM catches WHERE ${where}`,
        ...values,
      )!;
      this.run(`UPDATE catches SET sold_at = ? WHERE ${where}`, time, ...values);
      this.run('UPDATE players SET balance = balance + ? WHERE id = ?', sold.total, player);
      return { count: sold.count, total: sold.total };
    });
  }
  toggleLock(player: string, no: number): void {
    this.run('UPDATE catches SET locked = 1 - locked WHERE player = ? AND no = ? AND sold_at IS NULL', player, no);
  }
  /** Semua spesies yang pernah ditangkap, termasuk yang sudah dijual. */
  caughtNames(player: string): string[] {
    return this.all<{ name: string }>('SELECT DISTINCT name FROM catches WHERE player = ?', player).map((r) => r.name);
  }

  pets(player: string): Pet[] {
    return this.all(`SELECT ${PET} FROM player_pets WHERE player = ? AND released_at IS NULL ORDER BY no`, player);
  }
  /** Menyimpan pet dan memotong koin dalam satu transaksi; koin tidak pernah jadi negatif. */
  adopt(player: string, price: number, pet: { species: string; category: string | null; url: string }, time: number): Pet {
    return this.transaction(() => {
      const paid = this.run(
        'UPDATE players SET balance = balance - ?, free_gacha_used = 1 WHERE id = ? AND balance >= ?',
        price, player, price,
      );
      if (!paid.changes) throw new Error('saldo tidak cukup saat menyimpan pet');
      const no = this.nextNo('player_pets', player);
      const { lastInsertRowid } = this.run(
        'INSERT INTO player_pets (player, no, species, category, url, created_at) VALUES (?, ?, ?, ?, ?, ?)',
        player, no, pet.species, pet.category, pet.url, time,
      );
      this.run('UPDATE players SET active_pet = COALESCE(active_pet, ?) WHERE id = ?', lastInsertRowid, player);
      return this.get<Pet>(`SELECT ${PET} FROM player_pets WHERE id = ?`, lastInsertRowid)!;
    });
  }
  setActive(player: string, petId: number): void {
    this.run('UPDATE players SET active_pet = ? WHERE id = ?', petId, player);
  }
  rename(petId: number, nickname: string): void {
    this.run('UPDATE player_pets SET nickname = ? WHERE id = ?', nickname, petId);
  }
  feed(player: string, petId: number, price: number, xp: number, time: number): void {
    this.transaction(() => {
      const paid = this.run('UPDATE players SET balance = balance - ? WHERE id = ? AND balance >= ?', price, player, price);
      if (!paid.changes) throw new Error('saldo tidak cukup saat memberi makan');
      this.run('UPDATE player_pets SET xp = xp + ?, last_fed = ? WHERE id = ? AND player = ?', xp, time, petId, player);
    });
  }
  release(player: string, petId: number, time: number): void {
    this.transaction(() => {
      this.run('UPDATE player_pets SET released_at = ? WHERE id = ? AND player = ?', time, petId, player);
      this.run('UPDATE players SET active_pet = NULL WHERE id = ? AND active_pet = ?', player, petId);
    });
  }
}
