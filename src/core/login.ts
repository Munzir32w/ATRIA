import { normalizePhone } from '../utils/phone.js';

export type Login = { method: 'qr' } | { method: 'pairing'; phone: string };

export async function askLogin(ask: (question: string) => Promise<string>, print: (text: string) => void): Promise<Login> {
  print('\nPilih cara menautkan WhatsApp:\n  1) QR Code\n  2) Pairing Code\n');
  let choice = '';
  while (choice !== '1' && choice !== '2') choice = (await ask('Pilihan [1/2]: ')).trim();
  if (choice === '1') return { method: 'qr' };
  for (;;) {
    const phone = normalizePhone(await ask('Nomor WhatsApp (contoh 6281234567890): '));
    if (phone) return { method: 'pairing', phone };
    print('Nomornya belum valid. Pakai kode negara tanpa 0 di depan, misalnya 62812...');
  }
}
