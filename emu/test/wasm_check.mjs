import { readFileSync } from 'node:fs';
const bytes = readFileSync(process.argv[2]);
const mod = await WebAssembly.compile(bytes);
console.log('imports:', WebAssembly.Module.imports(mod).map(i => `${i.module}.${i.name}:${i.kind}`).join(', '));
const exportsList = WebAssembly.Module.exports(mod).map(e => e.name);
console.log('exports count:', exportsList.length);
const inst = await WebAssembly.instantiate(bytes, { env: {
  tpemu_host_log: (p, l) => {},
  tpemu_host_now_ms: () => 0,
}});
const e = inst.instance.exports;
console.log('abi:', e.tpemu_abi_version());
// rebuild the same frame ROM as the native battery
const prg = new Uint8Array(32768), chr = new Uint8Array(8192);
for (let i = 0; i < 8; i++) chr[16 + i] = 0xFF;
const code = [0x2C,0x02,0x20,0x10,0xFB, 0xA9,0x3F,0x8D,0x06,0x20, 0xA9,0x00,0x8D,0x06,0x20,
  0xA9,0x0F,0x8D,0x07,0x20, 0xA9,0x30,0x8D,0x07,0x20, 0xA9,0x20,0x8D,0x06,0x20, 0xA9,0x00,0x8D,0x06,0x20,
  0xA9,0x01,0x8D,0x07,0x20, 0x8D,0x07,0x20, 0xA9,0x00,0x8D,0x05,0x20, 0x8D,0x05,0x20,
  0xA9,0x0A,0x8D,0x01,0x20, 0x4C,0x00,0x80];
code[code.length - 2] = code.length - 3;
prg.set(code); prg[0x1000] = 0x40;
prg[0x7FFA]=0; prg[0x7FFB]=0x90; prg[0x7FFC]=0; prg[0x7FFD]=0x80; prg[0x7FFE]=0; prg[0x7FFF]=0x90;
const img = new Uint8Array(16 + 32768 + 8192);
img.set([0x4E,0x45,0x53,0x1A,2,1,0,0,0,0,0,0,0,0,0,0]);
img.set(prg, 16); img.set(chr, 16 + 32768);
const h = e.tpemu_create();
const scratch = new Uint8Array(inst.instance.exports.memory.buffer, e.tpemu_scratch_ptr(), e.tpemu_scratch_capacity());
scratch.set(img);
console.log('load rc:', e.tpemu_load_rom(h, img.length));
let samples = 0;
for (let i = 0; i < 4; i++) samples = e.tpemu_run_frame(h);
console.log('audio samples last frame:', samples);
// framebuffer hash (FNV-1a 64, BigInt)
const mem = new Uint8Array(inst.instance.exports.memory.buffer);
const fbPtr = e.tpemu_framebuffer(h, 0, 0, 0);
let hash = 1469598103934665603n;
for (let i = 0; i < 256 * 240 * 4; i++) { hash ^= BigInt(mem[fbPtr + i]); hash = (hash * 1099511628211n) & 0xFFFFFFFFFFFFFFFFn; }
console.log('fb hash:', hash.toString(16).padStart(16, '0'), '(native battery: 3b57408520671983)');
console.log('pixel(0,0):', mem[fbPtr], mem[fbPtr+1], mem[fbPtr+2]);
