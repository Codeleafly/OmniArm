#!/usr/bin/env node
/**
 * Strips useless trailing 0xFF erased-flash padding from ESP32 *.ino.merged.bin
 * images while keeping exact 4 KB (4096-byte) NOR flash sector alignment.
 *
 * Usage: node firmware/scripts/trim-merged-bin.mjs <input.merged.bin> [output.merged.bin]
 * Safe for flashing at offset 0x0 with ESPFlash / esptool.
 */
import fs from 'node:fs';

const SECTOR_SIZE = 4096;
const inputPath = process.argv[2];
const outputPath = process.argv[3] || inputPath;

if (!inputPath) {
  console.error('Usage: trim-merged-bin.mjs <input.merged.bin> [output.merged.bin]');
  process.exit(1);
}

const buf = fs.readFileSync(inputPath);
let lastDataByte = buf.length - 1;
while (lastDataByte >= 0 && buf[lastDataByte] === 0xff) {
  lastDataByte -= 1;
}

if (lastDataByte < 0) {
  console.error(`Refusing to trim all-0xFF image: ${inputPath}`);
  process.exit(1);
}

// Keep at least 1 sector and align up to 4096-byte flash sector boundary
const alignedLen = Math.min(
  buf.length,
  Math.ceil((lastDataByte + 1) / SECTOR_SIZE) * SECTOR_SIZE,
);

const trimmed = buf.subarray(0, alignedLen);
fs.writeFileSync(outputPath, trimmed);

const origMB = (buf.length / (1024 * 1024)).toFixed(2);
const newKB = (trimmed.length / 1024).toFixed(1);
const pctSaved = (((buf.length - trimmed.length) / buf.length) * 100).toFixed(1);
console.log(`Trimmed ${inputPath}: ${origMB} MB (${buf.length} B) -> ${newKB} KB (${trimmed.length} B) [saved ${pctSaved}%]`);
