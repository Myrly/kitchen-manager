export interface ContainerCalculationInput {
  total: number;
  unitType: 'weight' | 'count';
  maxPerGn1_1: number | null;
  maxSize: '1/1' | '1/2' | '1/3';
  allowOverfill: boolean;
  noContainer?: boolean;
}

export interface ContainerCalculation {
  total: number;
  capacity: number | null;
  amounts: number[];
}

const SIZE_FACTOR: Record<ContainerCalculationInput['maxSize'], number> = {
  '1/1': 1,
  '1/2': 0.5,
  '1/3': 1 / 3,
};

export function calculateContainers(input: ContainerCalculationInput): ContainerCalculation {
  const total = input.unitType === 'count'
    ? Math.max(0, Math.round(input.total))
    : Math.max(0, input.total);

  if (input.noContainer) return { total, capacity: null, amounts: [] };

  const gnCapacity = input.maxPerGn1_1;
  if (gnCapacity == null || !Number.isFinite(gnCapacity) || gnCapacity <= 0) {
    return { total, capacity: null, amounts: total === 0 ? [] : [total] };
  }

  const baseCapacity = gnCapacity * SIZE_FACTOR[input.maxSize];
  const capacity = input.unitType === 'count'
    ? Math.floor(baseCapacity * (input.allowOverfill ? 1.05 : 1))
    : baseCapacity * (input.allowOverfill ? 1.05 : 1);
  if (total === 0) return { total, capacity, amounts: [] };
  if (capacity <= 0) return { total, capacity, amounts: [] };

  const count = Math.max(1, Math.ceil(total / capacity));
  if (input.unitType === 'count') {
    const each = Math.floor(total / count);
    const remainder = total % count;
    return {
      total,
      capacity,
      amounts: Array.from({ length: count }, (_, index) => each + (index < remainder ? 1 : 0)),
    };
  }

  const each = total / count;
  return {
    total,
    capacity,
    amounts: Array.from({ length: count }, () => each),
  };
}
