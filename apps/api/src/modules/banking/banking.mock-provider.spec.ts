import { BadRequestException } from '@nestjs/common';
import { Job, Queue } from 'bullmq';
import { BankingService } from './banking.service';
import { BankProviderFactory } from './providers/provider.factory';
import {
  isBankProviderUsable,
  isMockBankProviderAvailable,
  MOCK_BANK_PROVIDER_UNAVAILABLE,
} from './providers/mock-availability';
import { BankSyncProcessor } from './jobs/bank-sync.processor';
import { PrismaService } from '../common/prisma/prisma.service';

// FR-H05 — the mock bank provider exists only in local development (and tests).
describe('mock bank provider availability (FR-H05)', () => {
  it.each([
    ['development', true],
    ['test', true],
    ['production', false],
    ['staging', false],
  ])('NODE_ENV=%p → available %p', (env, expected) => {
    expect(isMockBankProviderAvailable(env)).toBe(expected);
    expect(isBankProviderUsable('mock', env)).toBe(expected);
    expect(isBankProviderUsable('fintoc', env)).toBe(true);
  });

  it('NODE_ENV unset → unavailable (fail-closed)', () => {
    const original = process.env.NODE_ENV;
    delete process.env.NODE_ENV;
    try {
      expect(isMockBankProviderAvailable()).toBe(false);
    } finally {
      process.env.NODE_ENV = original;
    }
  });
});

describe('BankingService / BankSyncProcessor outside development (FR-H05)', () => {
  const ORIGINAL_ENV = process.env.NODE_ENV;
  const companyId = 'c1';
  const mockConn = { id: 'conn-1', companyId, provider: 'mock', status: 'ACTIVE' };

  let prisma: {
    bankConnection: { create: jest.Mock; findFirst: jest.Mock; findMany: jest.Mock };
    bankSyncRun: { create: jest.Mock };
  };
  let service: BankingService;
  let queue: { add: jest.Mock };
  let processor: BankSyncProcessor;

  const setEnv = (env: string) => {
    process.env.NODE_ENV = env;
  };

  beforeEach(() => {
    prisma = {
      bankConnection: {
        create: jest.fn().mockResolvedValue({ id: 'new' }),
        findFirst: jest.fn().mockResolvedValue(mockConn),
        findMany: jest.fn().mockResolvedValue([mockConn]),
      },
      bankSyncRun: { create: jest.fn() },
    };
    service = new BankingService(prisma as unknown as PrismaService, new BankProviderFactory());
    queue = { add: jest.fn() };
    processor = new BankSyncProcessor(
      service,
      prisma as unknown as PrismaService,
      queue as unknown as Queue,
    );
  });

  afterEach(() => {
    process.env.NODE_ENV = ORIGINAL_ENV;
  });

  it('production: creating a mock connection is rejected with a clear message, nothing written', async () => {
    setEnv('production');
    const dto = { bankAccountId: 'a1', provider: 'mock', providerAccountId: 'MOCK-001' };
    await expect(service.createConnection(companyId, dto)).rejects.toThrow(
      new BadRequestException(MOCK_BANK_PROVIDER_UNAVAILABLE),
    );
    expect(prisma.bankConnection.create).not.toHaveBeenCalled();
  });

  it('development: the mock connection is still created', async () => {
    setEnv('development');
    const dto = { bankAccountId: 'a1', provider: 'mock', providerAccountId: 'MOCK-001' };
    await service.createConnection(companyId, dto);
    expect(prisma.bankConnection.create).toHaveBeenCalledTimes(1);
  });

  it('production: syncBalance / syncMovements on a mock connection write nothing', async () => {
    setEnv('production');
    await expect(service.syncBalance('conn-1', companyId)).rejects.toThrow(BadRequestException);
    await expect(
      service.syncMovements('conn-1', companyId, new Date(), new Date()),
    ).rejects.toThrow(BadRequestException);
    expect(prisma.bankSyncRun.create).not.toHaveBeenCalled();
  });

  it('production: the cron job enqueues nothing for mock connections', async () => {
    setEnv('production');
    const result = await processor.process({ name: 'sync-all-active', data: { companyId } } as Job);
    expect(result).toEqual({ connectionsScheduled: 0 });
    expect(queue.add).not.toHaveBeenCalled();
  });

  it('production: an already-queued mock sync job is skipped (not failed, no retries)', async () => {
    setEnv('production');
    for (const name of ['sync-balance', 'sync-movements']) {
      const result = await processor.process({
        name,
        data: { connectionId: 'conn-1', companyId },
      } as Job);
      expect(result).toEqual({ skipped: true, reason: 'mock-provider-unavailable' });
    }
    expect(prisma.bankSyncRun.create).not.toHaveBeenCalled();
  });

  it('development: the cron job still schedules the mock connection', async () => {
    setEnv('development');
    const result = await processor.process({ name: 'sync-all-active', data: { companyId } } as Job);
    expect(result).toEqual({ connectionsScheduled: 1 });
    expect(queue.add).toHaveBeenCalledTimes(2);
  });
});
