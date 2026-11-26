import test from "node:test";
import assert from "node:assert/strict";
import { providerPayloadMetadata, splitUtf8Payload, stable, targetValue } from "../scripts/migrate-supabase-to-d1.mjs";

test("PostgreSQL JSON and D1 JSON text normalize to the same canonical value", () => {
  const column={data_type:"jsonb"};
  const postgres=targetValue({z:1,a:{y:true,x:2}},column);
  const d1=targetValue('{"z":1,"a":{"y":true,"x":2}}',column);
  assert.equal(postgres,d1);
  assert.equal(postgres,'{"a":{"x":2,"y":true},"z":1}');
});

test("migration conversion preserves SQLite boolean and timestamp representations", () => {
  assert.equal(targetValue(false,{data_type:"boolean"}),0);
  assert.equal(targetValue(true,{data_type:"boolean"}),1);
  assert.equal(targetValue("2026-11-08T12:00:00Z",{data_type:"timestamp with time zone"}),"2026-11-08T12:00:00Z");
});

test("stable object hashing ignores nested property order", () => {
  assert.deepEqual(stable({b:{y:2,x:1},a:0}),{a:0,b:{x:1,y:2}});
});

test("UTF-8 chunking keeps Unicode intact and within the D1 row budget", () => {
  const payload = "😀éNFL".repeat(120_000);
  const chunks = splitUtf8Payload(payload, 40_000);
  assert.ok(chunks.length > 1);
  assert.equal(chunks.join(""), payload);
  assert.ok(chunks.every((chunk) => Buffer.byteLength(chunk, "utf8") <= 40_000));
});

test("oversized provider payloads receive deterministic chunk metadata", () => {
  const payload = JSON.stringify({ events: ["play ".repeat(350_000)] });
  const first = providerPayloadMetadata(payload);
  const second = providerPayloadMetadata(payload);
  assert.equal(first.storage, "chunked");
  assert.equal(first.length, Buffer.byteLength(payload, "utf8"));
  assert.equal(first.sha256, second.sha256);
  assert.equal(first.chunks.join(""), payload);
});
