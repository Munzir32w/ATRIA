import type { Catch, GameStore, Pet } from '../../database/game.js';
import { UserError } from '../../utils/errors.js';
import type { AtriaPlay, Draw } from '../atria-play/client.js';
import { coins, duration, RULES, toCents } from './rules.js';

const NOT_FOUND = 'Nomor itu tidak ada di daftarmu';

/** Aturan mancing dan pet. Tampilan pesannya ada di commands/game. */
export class Game {
  /** Koin yang sedang dipakai gacha berjalan; baru benar-benar dipotong setelah pet didapat. */
  private readonly held = new Map<string, number>();

  constructor(
    readonly store: GameStore,
    readonly play: AtriaPlay,
    readonly now: () => number = Date.now,
  ) {}

  available(player: string): number {
    return this.store.player(player).balance - (this.held.get(player) ?? 0);
  }

  private spendable(player: string, price: number): void {
    if (this.available(player) < price) throw new UserError(`Koinmu belum cukup, butuh ${coins(price)}`);
  }

  private cooldown(last: number, length: number): void {
    const left = last + length - this.now();
    if (left > 0) throw new UserError(`Tunggu ${duration(left)} lagi ya~`);
  }

  private configured(): void {
    if (!this.play.configured) throw new UserError('Fitur ini belum diatur pemilik aku (ATRIA_PLAY_KEY)');
  }

  async fish(player: string, signal: AbortSignal): Promise<Draw> {
    this.configured();
    this.cooldown(this.store.player(player).lastFish, RULES.fishCooldownMs);
    if (this.store.bagTotals(player).count >= RULES.bagSize) throw new UserError('Tasmu penuh, jual dulu dengan .jual');
    // Jeda dihitung sejak mencoba, supaya kegagalan tidak membuat server dihujani permintaan.
    this.store.setCooldown(player, 'last_fish', this.now());
    const draw = await this.play.draw('fishing', signal);
    this.store.addCatch(
      player,
      {
        name: draw.name,
        rarity: draw.rarity ?? null,
        habitat: draw.habitat ?? null,
        size: draw.size ?? null,
        weight: draw.weight ?? null,
        price: toCents(draw.sell_price),
        url: draw.url,
      },
      this.now(),
    );
    return draw;
  }

  async gacha(player: string, signal: AbortSignal): Promise<{ pet: Pet; price: number }> {
    this.configured();
    const state = this.store.player(player);
    this.cooldown(state.lastGacha, RULES.gachaCooldownMs);
    if (this.store.pets(player).length >= RULES.maxPets) {
      throw new UserError(`Petmu sudah ${RULES.maxPets} ekor, lepas salah satu dulu dengan .lepas`);
    }
    const price = state.freeGachaUsed ? RULES.gachaPrice : 0;
    this.spendable(player, price);
    this.store.setCooldown(player, 'last_gacha', this.now());
    this.held.set(player, price);
    try {
      const draw = await this.play.draw('gacha', signal);
      const pet = this.store.adopt(player, price, { species: draw.name, category: draw.category ?? null, url: draw.url }, this.now());
      return { pet, price };
    } finally {
      this.held.delete(player);
    }
  }

  private catchAt(player: string, no: number): Catch {
    const fish = this.store.fish(player, no);
    if (!fish) throw new UserError(NOT_FOUND);
    return fish;
  }

  /** `no === null`: semua yang tidak dikunci. */
  sell(player: string, no: number | null): { count: number; total: number; name?: string } {
    const fish = no === null ? undefined : this.catchAt(player, no);
    if (fish?.locked) throw new UserError(`${fish.name} dikunci. Buka dulu dengan .kunci ${no}`);
    const sold = this.store.sell(player, no, this.now());
    if (!sold.count) throw new UserError('Tidak ada ikan yang bisa dijual nih~');
    return { ...sold, ...(fish && { name: fish.name }) };
  }

  toggleLock(player: string, no: number): Catch {
    this.catchAt(player, no);
    this.store.toggleLock(player, no);
    return this.catchAt(player, no);
  }

  async collection(player: string): Promise<{ caught: number; total: number }> {
    const catalog = new Set((await this.play.fishNames()).map((n) => n.toLowerCase()));
    const caught = this.store.caughtNames(player).filter((n) => catalog.has(n.toLowerCase())).length;
    return { caught, total: catalog.size };
  }

  petAt(player: string, no: number): Pet {
    const pet = this.store.pets(player).find((p) => p.no === no);
    if (!pet) throw new UserError(NOT_FOUND);
    return pet;
  }

  activePet(player: string): Pet {
    const { activePet } = this.store.player(player);
    const pet = this.store.pets(player).find((p) => p.id === activePet);
    if (!pet) throw new UserError('Belum ada pet aktif. Pakai .gacha, atau pilih dengan .pilihpet <nomor>');
    return pet;
  }

  choose(player: string, no: number): Pet {
    const pet = this.petAt(player, no);
    this.store.setActive(player, pet.id);
    return pet;
  }

  rename(player: string, nickname: string): void {
    const name = nickname.trim();
    const length = [...name].length;
    if (!length || length > RULES.nicknameLength || /[\r\n]/.test(name)) {
      throw new UserError(`Nama panggilan 1 sampai ${RULES.nicknameLength} karakter, satu baris yaa~`);
    }
    this.store.rename(this.activePet(player).id, name);
  }

  feed(player: string): Pet {
    const pet = this.activePet(player);
    this.cooldown(pet.lastFed, RULES.feedCooldownMs);
    this.spendable(player, RULES.feedPrice);
    this.store.feed(player, pet.id, RULES.feedPrice, RULES.feedXp, this.now());
    return this.activePet(player);
  }

  release(player: string, no: number): Pet {
    const pet = this.petAt(player, no);
    this.store.release(player, pet.id, this.now());
    return pet;
  }
}
