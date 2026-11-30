import { NotFoundException } from '@nestjs/common';
import type { Repository } from 'typeorm';
import { plainToInstance } from 'class-transformer';
import { PaginationQueryDto } from '#src/common/pagination/pagination-query.dto.js';
import type { TaskEntity } from '#src/entities/task.entity.js';
import type { TaskEventsQueue } from '#src/task-events/task-events.queue.js';
import { TasksService } from './tasks.service.js';

describe('TasksService', () => {
  const events = { publishCreated: jest.fn().mockResolvedValue(true) };

  function makeService(repo: Partial<Repository<TaskEntity>>): TasksService {
    return new TasksService(
      repo as Repository<TaskEntity>,
      events as unknown as TaskEventsQueue,
    );
  }

  beforeEach(() => events.publishCreated.mockClear());

  it('create() saves a new task', async () => {
    const created = { title: 'Write tests' } as TaskEntity;
    const saved = { ...created, id: '1' } as TaskEntity;
    const repo = {
      create: jest.fn().mockReturnValue(created),
      save: jest.fn().mockResolvedValue(saved),
    };

    const service = makeService(repo);
    await expect(service.create({ title: 'Write tests' })).resolves.toEqual(
      saved,
    );
    expect(repo.create).toHaveBeenCalledWith({ title: 'Write tests' });
    expect(repo.save).toHaveBeenCalledWith(created);
  });

  it('create() queues a task-created event for the saved task', async () => {
    const repo = {
      create: jest.fn().mockReturnValue({}),
      save: jest.fn().mockResolvedValue({ id: '01T' }),
    };
    await makeService(repo).create({ title: 'x' });
    expect(events.publishCreated).toHaveBeenCalledWith('01T');
  });

  it('findAll() reads one page and reports the total', async () => {
    const repo = {
      findAndCount: jest.fn().mockResolvedValue([[{ id: 'a' }], 41]),
    };
    const query = plainToInstance(PaginationQueryDto, {
      page: '3',
      pageSize: '20',
    });

    await expect(makeService(repo).findAll(query)).resolves.toEqual({
      items: [{ id: 'a' }],
      total: 41,
      page: 3,
      pageSize: 20,
      totalPages: 3,
    });
    expect(repo.findAndCount).toHaveBeenCalledWith(
      expect.objectContaining({ skip: 40, take: 20 }),
    );
  });

  it('findOne() throws NotFoundException for an unknown id', async () => {
    const repo = { findOne: jest.fn().mockResolvedValue(null) };

    const service = makeService(repo);
    await expect(service.findOne('missing')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('update() merges the DTO onto the existing task', async () => {
    const existing = { id: '1', title: 'Old', done: false } as TaskEntity;
    const repo = {
      findOne: jest.fn().mockResolvedValue(existing),
      save: jest
        .fn()
        .mockImplementation((task: TaskEntity) => Promise.resolve(task)),
    };

    const service = makeService(repo);
    const result = await service.update('1', { done: true });
    expect(result).toEqual({ id: '1', title: 'Old', done: true });
  });

  it('remove() soft-removes the task', async () => {
    const existing = { id: '1' } as TaskEntity;
    const repo = {
      findOne: jest.fn().mockResolvedValue(existing),
      softRemove: jest.fn().mockResolvedValue(existing),
    };

    const service = makeService(repo);
    await service.remove('1');
    expect(repo.softRemove).toHaveBeenCalledWith(existing);
  });
});
