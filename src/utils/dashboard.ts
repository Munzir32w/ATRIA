const WIDTH = 33;

export function renderDashboard(title: string[], sections: [string, string][][]): string {
  const line = (text: string) => `│${text.slice(0, WIDTH).padEnd(WIDTH)}│`;
  const center = (text: string) => line(' '.repeat(Math.max(0, Math.floor((WIDTH - text.length) / 2))) + text);
  const rule = (left: string, right: string) => left + '─'.repeat(WIDTH) + right;
  const body = sections.flatMap((rows) => [rule('├', '┤'), ...rows.map(([k, v]) => line(` ${k.padEnd(11)}: ${v}`))]);
  return [rule('╭', '╮'), ...title.map(center), ...body, rule('╰', '╯')].join('\n');
}
