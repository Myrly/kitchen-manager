import { calculateContainers } from '../src/services/production-calculation.ts';

function assertEquals(actual, expected) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`Expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}

Deno.test('distributes weight evenly across the minimum number of GN containers', () => {
  const result = calculateContainers({
    total: 24_000,
    unitType: 'weight',
    maxPerGn1_1: 5_000,
    maxSize: '1/1',
    allowOverfill: false,
  });
  assertEquals(result.amounts.length, 5);
  assertEquals(result.amounts, [4_800, 4_800, 4_800, 4_800, 4_800]);
});

Deno.test('balances integer portions with the smallest possible difference', () => {
  const result = calculateContainers({
    total: 170,
    unitType: 'count',
    maxPerGn1_1: 24,
    maxSize: '1/1',
    allowOverfill: false,
  });
  assertEquals(result.amounts, [22, 22, 21, 21, 21, 21, 21, 21]);
});

Deno.test('scales capacities for half and third GN sizes', () => {
  const half = calculateContainers({
    total: 5_000,
    unitType: 'weight',
    maxPerGn1_1: 6_000,
    maxSize: '1/2',
    allowOverfill: false,
  });
  const third = calculateContainers({
    total: 5_000,
    unitType: 'count',
    maxPerGn1_1: 25,
    maxSize: '1/3',
    allowOverfill: false,
  });
  assertEquals(half.capacity, 3_000);
  assertEquals(third.capacity, 8);
});

Deno.test('optional five-percent overfill can avoid an additional container', () => {
  const result = calculateContainers({
    total: 25,
    unitType: 'count',
    maxPerGn1_1: 24,
    maxSize: '1/1',
    allowOverfill: true,
  });
  assertEquals(result.amounts, [25]);
});

Deno.test('does not invent a container capacity when none is configured', () => {
  const result = calculateContainers({
    total: 12,
    unitType: 'weight',
    maxPerGn1_1: null,
    maxSize: '1/1',
    allowOverfill: false,
  });
  assertEquals(result.capacity, null);
  assertEquals(result.amounts, [12]);
});

Deno.test('does not claim to fit a piece when scaled capacity is below one', () => {
  const result = calculateContainers({
    total: 1,
    unitType: 'count',
    maxPerGn1_1: 1,
    maxSize: '1/3',
    allowOverfill: false,
  });
  assertEquals(result.capacity, 0);
  assertEquals(result.amounts, []);
});

Deno.test('does not calculate containers when the meal does not use containers', () => {
  const result = calculateContainers({
    total: 2400,
    unitType: 'weight',
    maxPerGn1_1: 1000,
    maxSize: '1/1',
    allowOverfill: false,
    noContainer: true,
  });
  assertEquals(result.total, 2400);
  assertEquals(result.capacity, null);
  assertEquals(result.amounts, []);
});
