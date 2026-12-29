"""Identify the embedded Phase 6B networks and verify the matched Full network bytes."""

import argparse
import hashlib
import json
import mmap
import re
import subprocess
from pathlib import Path
from tempfile import TemporaryDirectory

NET = rb"nn-[0-9a-f]{12}\.nnue"
ROOT = Path(__file__).resolve().parents[3]
ENGINES = ROOT / "apps" / "web" / "public" / "engines"


def read_leb(data, cursor, signed=False):
    value = shift = 0
    while True:
        byte = data[cursor]
        cursor += 1
        value |= (byte & 0x7f) << shift
        shift += 7
        if not byte & 0x80:
            if signed and byte & 0x40:
                value -= 1 << shift
            return value, cursor


def initial_memory(data):
    """Recreate active data segments, including zero-filled gaps between segments."""
    if data[:8] != b"\0asm\1\0\0\0":
        raise ValueError("Expected WebAssembly version 1")
    cursor = 8
    while cursor < len(data):
        section = data[cursor]
        size, cursor = read_leb(data, cursor + 1)
        if section == 11:
            break
        cursor += size
    else:
        return bytearray()
    count, cursor = read_leb(data, cursor)
    segments = []
    uncompressed_size = 0
    for _ in range(count):
        mode, cursor = read_leb(data, cursor)
        offset = None
        if mode in (0, 2):
            if mode == 2:
                memory_index, cursor = read_leb(data, cursor)
                if memory_index != 0:
                    raise ValueError("Expected the first linear memory")
            if data[cursor] != 0x41:
                raise ValueError("Expected an i32.const data offset")
            offset, cursor = read_leb(data, cursor + 1, signed=True)
            if data[cursor] != 0x0b or offset < 0:
                raise ValueError("Invalid data offset expression")
            cursor += 1
        elif mode != 1:
            raise ValueError("Unsupported data segment mode")
        length, cursor = read_leb(data, cursor)
        if offset is not None:
            segments.append((offset, cursor, length))
            uncompressed_size = max(uncompressed_size, offset + length)
        cursor += length
    memory = bytearray(uncompressed_size)
    for offset, start, length in segments:
        memory[offset:offset + length] = data[start:start + length]
    return memory


def main(binary):
    with TemporaryDirectory(prefix="stockfish-phase6b-") as directory:
        exported = Path(directory) / "default.nnue"
        result = subprocess.run([str(binary), "export_net", exported.name], cwd=directory,
                                check=True, capture_output=True, text=True, timeout=30)
        payload = exported.read_bytes()
    network_sha256 = hashlib.sha256(payload).hexdigest()
    network_name = "nn-" + network_sha256[:12] + ".nnue"
    assets = {}
    for variant, name in [("full", "stockfish-19-single.wasm"), ("lite", "stockfish-19-lite-single.wasm")]:
        with (ENGINES / name).open("rb") as source, mmap.mmap(source.fileno(), 0, access=mmap.ACCESS_READ) as data:
            assets[variant] = {
                "network_names": sorted({match.decode() for match in re.findall(NET, data)}),
                "native_export_file_offset": data.find(payload),
                "native_export_memory_offset": initial_memory(data).find(payload),
            }
    return {"native_uci": result.stdout.strip(), "exported_network": network_name,
            "exported_sha256": network_sha256, "exported_size_bytes": len(payload), "wasm": assets}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("binary", type=Path)
    args = parser.parse_args()
    print(json.dumps(main(args.binary.resolve(strict=True)), indent=2))
