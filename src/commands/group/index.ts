import { jidNormalizedUser, type GroupMetadata, type GroupParticipant } from 'baileys';
import type { GroupSettings } from '../../database/group.js';
import { inviteLink, mentionText } from '../../services/group/actions.js';
import { DEFAULT_GOODBYE, DEFAULT_WELCOME, renderTemplate } from '../../services/group/members.js';
import type { Command, CommandContext } from '../../types/index.js';
import { UserError } from '../../utils/errors.js';
import { contextInfo, oneTarget, quotedText, targets } from '../shared.js';

const TAG_COOLDOWN_MS = 60_000;
const MAX_PEOPLE = 5; // aksi massal berisiko membuat akun diblokir

type Extra = Pick<Command, 'name' | 'description' | 'usage' | 'run'> & { botAdmin?: boolean; open?: boolean };
/** Bawaan: hanya admin grup (dan pemilik bot). `open` = semua anggota. */
const group = ({ open, ...command }: Extra): Command => ({
  category: 'GROUP',
  permission: open ? 'all' : 'admin',
  groupOnly: true,
  ...command,
});

const metadata = (ctx: CommandContext) => ctx.features.groups.get(ctx.chat);

const isSame = (p: GroupParticipant, id: string) =>
  [p.id, p.lid, p.phoneNumber].some((x) => !!x && jidNormalizedUser(x) === jidNormalizedUser(id));

/** Anggota yang dituju, dengan ID seperti yang dipakai grup. Akun bot dan pembuat grup dilindungi. */
function member(ctx: CommandContext, data: GroupMetadata, target: string, protect: boolean): GroupParticipant {
  const found = data.participants.find((p) => isSame(p, target));
  if (!found) throw new UserError('Orangnya tidak ada di grup ini~');
  if (protect) {
    const self = ctx.features.self();
    const owner = ctx.config.ownerNumber && `${ctx.config.ownerNumber}@s.whatsapp.net`;
    if ([self.id, self.lid, owner].some((id) => !!id && isSame(found, id))) throw new UserError('Aku tidak mau melakukan itu ke pemilikku ya~');
    if (found.admin === 'superadmin') throw new UserError('Itu pembuat grupnya, tidak bisa~');
  }
  return found;
}

async function changeMember(ctx: CommandContext, action: 'remove' | 'promote' | 'demote', usage: string, done: string): Promise<void> {
  const data = await metadata(ctx);
  const user = member(ctx, data, oneTarget(ctx, usage), action !== 'promote').id;
  const [result] = await ctx.features.groupApi.participants(ctx.chat, [user], action);
  ctx.features.groups.invalidate(ctx.chat);
  if (result && result.status !== '200') throw new UserError(`WhatsApp menolak (kode ${result.status})`);
  await ctx.send({ text: `${mentionText(user)} ${done}`, mentions: [user] });
}

async function tag(ctx: CommandContext, text: string, list: boolean): Promise<void> {
  const last = ctx.features.cooldowns.get(ctx.chat) ?? 0;
  if (Date.now() - last < TAG_COOLDOWN_MS) throw new UserError('Jangan sering-sering tag semua yaa, tunggu semenit~');
  const ids = (await metadata(ctx)).participants.map((p) => p.id);
  ctx.features.cooldowns.set(ctx.chat, Date.now());
  const lines = list ? [text || '📢 Halo semuanya!', '', ...ids.map((id) => `• ${mentionText(id)}`)] : [text || '📢'];
  await ctx.send({ text: lines.join('\n'), mentions: ids });
}

function toggle(ctx: CommandContext, key: 'welcome' | 'goodbye') {
  return async (): Promise<void> => {
    const textKey = `${key}Text` as const;
    const fallback = key === 'welcome' ? DEFAULT_WELCOME : DEFAULT_GOODBYE;
    const [action = ''] = ctx.args;
    const store = ctx.db.group;
    if (action === 'on' || action === 'off') {
      store.set(ctx.chat, key, action === 'on' ? 1 : 0);
      await ctx.reply(`${key} ${action === 'on' ? 'dinyalakan ✅' : 'dimatikan'}`);
    } else if (action === 'set') {
      const template = ctx.rawArgs.slice(3).trim();
      if (!template || template.length > 1000) throw new UserError(`Tulis pesannya (maks 1000 huruf): ${ctx.config.prefix}${key} set Halo {user}`);
      store.set(ctx.chat, textKey, template);
      await ctx.reply(`Pesan ${key} disimpan ✨`);
    } else if (action === 'reset') {
      store.set(ctx.chat, textKey, null);
      await ctx.reply(`Pesan ${key} kembali ke bawaan`);
    } else {
      const settings = store.settings(ctx.chat);
      const data = await metadata(ctx);
      const preview = renderTemplate(settings[textKey] ?? fallback, [ctx.sender], { subject: data.subject, size: data.participants.length });
      await ctx.reply(
        `${key}: ${settings[key] ? 'aktif' : 'mati'}\nContoh: ${preview}\n\n${ctx.config.prefix}${key} on|off|reset|set <teks>\nKode: {user} {grup} {jumlah}`,
      );
    }
  };
}

const setting = <K extends keyof GroupSettings>(ctx: CommandContext, key: K, value: GroupSettings[K]) => ctx.db.group.set(ctx.chat, key, value);

/** Saklar bot per grup; hanya pemilik. */
const botSwitch: Command = {
  name: 'bot',
  category: 'GROUP',
  description: 'Nyalakan atau matikan bot di grup ini',
  usage: 'bot on|off',
  permission: 'owner',
  groupOnly: true,
  async run(ctx) {
    const action = ctx.args[0]?.toLowerCase();
    if (action === 'on' || action === 'off') {
      ctx.db.group.set(ctx.chat, 'botOff', action === 'off' ? 1 : 0);
      if (action === 'off') ctx.features.sessions.end(ctx.chat);
    }
    const off = ctx.db.group.settings(ctx.chat).botOff;
    await ctx.reply(off ? `🔴 Bot dimatikan di grup ini. ${ctx.config.prefix}bot on untuk menyalakan.` : '🟢 Bot aktif di grup ini');
  },
};

export const groupCommands: Command[] = [
  botSwitch,
  group({ name: 'tagall', description: 'Mention semua anggota', usage: 'tagall [pesan]', run: (ctx) => tag(ctx, ctx.rawArgs, true) }),
  group({
    name: 'hidetag',
    description: 'Mention semua anggota tanpa daftar',
    usage: 'hidetag <pesan>',
    run: (ctx) => tag(ctx, ctx.rawArgs || quotedText(ctx), false),
  }),
  group({
    name: 'groupinfo',
    description: 'Informasi grup',
    open: true,
    async run(ctx) {
      const data = await metadata(ctx);
      const admins = data.participants.filter((p) => p.admin).length;
      const created = data.creation ? new Date(data.creation * 1000).toISOString().slice(0, 10) : '-';
      await ctx.reply(
        [`👥 ${data.subject}`, `Anggota: ${data.participants.length}`, `Admin: ${admins}`, `Dibuat: ${created}`, '', data.desc || '(tanpa deskripsi)'].join('\n'),
      );
    },
  }),
  group({
    name: 'linkgroup',
    description: 'Link undangan grup',
    botAdmin: true,
    async run(ctx) {
      const code = await ctx.features.groupApi.inviteCode(ctx.chat);
      if (!code) throw new UserError('Gagal mengambil link grup');
      await ctx.reply(inviteLink(code));
    },
  }),
  group({
    name: 'revoke',
    description: 'Ganti link undangan (yang lama hangus)',
    botAdmin: true,
    async run(ctx) {
      const code = await ctx.features.groupApi.revoke(ctx.chat);
      if (!code) throw new UserError('Gagal memperbarui link grup');
      await ctx.reply(`Link lama sudah hangus. Link baru:\n${inviteLink(code)}`);
    },
  }),
  group({ name: 'welcome', description: 'Pesan anggota baru', usage: 'welcome on|off|set <teks>|reset', run: (ctx) => toggle(ctx, 'welcome')() }),
  group({ name: 'goodbye', description: 'Pesan anggota keluar', usage: 'goodbye on|off|set <teks>|reset', run: (ctx) => toggle(ctx, 'goodbye')() }),
  group({
    name: 'antilink',
    description: 'Hapus link dari anggota',
    usage: 'antilink on|kick|off|allow <domain>|remove <domain>',
    async run(ctx) {
      const [action = '', raw = ''] = ctx.args.map((a) => a.toLowerCase());
      const domain = raw.replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/.*$/, '');
      if (action === 'on' || action === 'kick' || action === 'off') {
        setting(ctx, 'antilink', action === 'on' ? 'delete' : action);
      } else if (action === 'allow' || action === 'remove') {
        if (!/^([a-z0-9-]+\.)+[a-z]{2,}$/.test(domain)) throw new UserError('Tulis domainnya, contoh: youtube.com');
        if (action === 'allow') ctx.db.group.allowDomain(ctx.chat, domain);
        else if (!ctx.db.group.removeDomain(ctx.chat, domain)) throw new UserError('Domain itu tidak ada di daftar');
      }
      const mode = { off: 'mati', delete: 'hapus pesan', kick: 'hapus dan keluarkan' }[ctx.db.group.settings(ctx.chat).antilink];
      await ctx.reply(`Antilink: ${mode}\nDiizinkan: ${ctx.db.group.domains(ctx.chat).join(', ') || '-'}\n(Aku harus admin supaya bisa menghapus)`);
    },
  }),
  group({
    name: 'antispam',
    description: 'Batasi pesan beruntun',
    usage: 'antispam on [jumlah] [detik] | off',
    async run(ctx) {
      const [action = '', max, seconds] = ctx.args.map((a) => a.toLowerCase());
      if (action === 'on') {
        const number = (value: string | undefined, fallback: number, low: number, high: number) =>
          value === undefined ? fallback : Math.min(high, Math.max(low, Math.trunc(Number(value)) || fallback));
        setting(ctx, 'antispam', 1);
        setting(ctx, 'spamMax', number(max, 6, 3, 50));
        setting(ctx, 'spamSeconds', number(seconds, 5, 2, 60));
      } else if (action === 'off') setting(ctx, 'antispam', 0);
      const s = ctx.db.group.settings(ctx.chat);
      await ctx.reply(`Antispam: ${s.antispam ? `aktif, maksimal ${s.spamMax} pesan per ${s.spamSeconds} detik` : 'mati'}`);
    },
  }),
  group({
    name: 'setname',
    description: 'Ubah nama grup',
    usage: 'setname <nama>',
    botAdmin: true,
    async run(ctx) {
      if (!ctx.rawArgs || ctx.rawArgs.length > 100) throw new UserError('Nama grup 1 sampai 100 huruf yaa~');
      await ctx.features.groupApi.subject(ctx.chat, ctx.rawArgs);
      ctx.features.groups.invalidate(ctx.chat);
      await ctx.reply('Nama grup diganti ✨');
    },
  }),
  group({
    name: 'setdesc',
    description: 'Ubah deskripsi grup',
    usage: 'setdesc <deskripsi>',
    botAdmin: true,
    async run(ctx) {
      const text = ctx.rawArgs || quotedText(ctx);
      if (!text || text.length > 2000) throw new UserError('Deskripsi 1 sampai 2000 huruf yaa~');
      await ctx.features.groupApi.description(ctx.chat, text);
      ctx.features.groups.invalidate(ctx.chat);
      await ctx.reply('Deskripsi grup diganti ✨');
    },
  }),
  group({ name: 'promote', description: 'Jadikan admin', usage: 'promote @user', botAdmin: true, run: (ctx) => changeMember(ctx, 'promote', 'promote @user', 'sekarang admin 🎉') }),
  group({ name: 'demote', description: 'Turunkan admin', usage: 'demote @user', botAdmin: true, run: (ctx) => changeMember(ctx, 'demote', 'demote @user', 'bukan admin lagi') }),
  group({ name: 'kick', description: 'Keluarkan anggota', usage: 'kick @user', botAdmin: true, run: (ctx) => changeMember(ctx, 'remove', 'kick @user', 'sudah dikeluarkan') }),
  group({
    name: 'add',
    description: 'Tambahkan anggota',
    usage: 'add 628xxxx',
    botAdmin: true,
    async run(ctx) {
      const numbers = contextInfo(ctx)?.mentionedJid?.length ? [] : targets(ctx).slice(0, MAX_PEOPLE);
      if (!numbers.length) throw new UserError(`Tulis nomornya: ${ctx.config.prefix}add 628123456789`);
      const results = await ctx.features.groupApi.participants(ctx.chat, numbers, 'add');
      ctx.features.groups.invalidate(ctx.chat);
      const reason: Record<string, string> = {
        '200': 'ditambahkan ✅',
        '403': 'privasinya menolak, kirim link undangan ke dia (.linkgroup)',
        '408': 'baru saja keluar, belum bisa ditambahkan',
        '409': 'sudah ada di grup',
      };
      const lines = numbers.map((n, i) => `${mentionText(n)}: ${reason[results[i]?.status ?? ''] ?? `ditolak (${results[i]?.status ?? '?'})`}`);
      await ctx.send({ text: lines.join('\n'), mentions: numbers });
    },
  }),
  group({
    name: 'mute',
    description: 'Hanya admin yang bisa kirim pesan',
    botAdmin: true,
    async run(ctx) {
      await ctx.features.groupApi.setting(ctx.chat, 'announcement');
      await ctx.reply('🔇 Grup ditutup, hanya admin yang bisa kirim pesan');
    },
  }),
  group({
    name: 'unmute',
    description: 'Semua anggota bisa kirim pesan lagi',
    botAdmin: true,
    async run(ctx) {
      await ctx.features.groupApi.setting(ctx.chat, 'not_announcement');
      await ctx.reply('🔊 Grup dibuka lagi');
    },
  }),
];
