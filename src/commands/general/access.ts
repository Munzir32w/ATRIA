import { mentionText } from '../../services/group/actions.js';
import { TIERS } from '../../services/limit/tiers.js';
import type { Command, CommandContext } from '../../types/index.js';
import { UserError } from '../../utils/errors.js';
import { targets } from '../shared.js';

async function setTier(ctx: CommandContext, name: string, tier: 'vip' | 'vvip' | null): Promise<void> {
  const found = targets(ctx);
  if (!found.length) throw new UserError(`Tag, balas pesannya, atau tulis nomornya: ${ctx.config.prefix}${name} 628xxxx`);
  for (const jid of found.slice(0, 10)) ctx.db.social.setTier(await ctx.features.userId(jid), tier);
  const { label, daily } = TIERS[tier ?? 'free'];
  const limit = daily === Infinity ? 'unlimited' : `${daily} per hari`;
  await ctx.send({ text: `✅ ${found.map(mentionText).join(' ')} sekarang ${label} (limit ${limit})`, mentions: found });
}

const tierCommand = (name: string, description: string, tier: 'vip' | 'vvip' | null): Command => ({
  name,
  category: 'GENERAL',
  description,
  usage: `${name} @user | 628xxxx`,
  permission: 'owner',
  run: (ctx) => setTier(ctx, name, tier),
});

export const accessCommands = [
  tierCommand('addvip', 'Jadikan user VIP', 'vip'),
  tierCommand('addvvip', 'Jadikan user VVIP', 'vvip'),
  tierCommand('delvip', 'Kembalikan user ke Gratis', null),
];
