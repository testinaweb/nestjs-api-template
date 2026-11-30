import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { toPage, type Page } from '#src/common/pagination/page.js';
import type { PaginationQueryDto } from '#src/common/pagination/pagination-query.dto.js';
import { TaskEntity } from '#src/entities/task.entity.js';
import { TaskEventsQueue } from '#src/task-events/task-events.queue.js';
import type { CreateTaskDto } from './dto/create-task.dto.js';
import type { UpdateTaskDto } from './dto/update-task.dto.js';

@Injectable()
export class TasksService {
  constructor(
    @InjectRepository(TaskEntity)
    private readonly repo: Repository<TaskEntity>,
    private readonly events: TaskEventsQueue,
  ) {}

  /** Saves the task, then hands follow-up work to `services/worker` via the queue. */
  async create(dto: CreateTaskDto): Promise<TaskEntity> {
    const task = await this.repo.save(this.repo.create(dto));
    await this.events.publishCreated(task.id);
    return task;
  }

  async findAll(query: PaginationQueryDto): Promise<Page<TaskEntity>> {
    const [items, total] = await this.repo.findAndCount({
      order: { createdAt: 'DESC', id: 'DESC' },
      skip: query.skip,
      take: query.take,
    });
    return toPage(items, total, query);
  }

  async findOne(id: string): Promise<TaskEntity> {
    const task = await this.repo.findOne({ where: { id } });
    if (!task) throw new NotFoundException(`Task '${id}' not found`);
    return task;
  }

  async update(id: string, dto: UpdateTaskDto): Promise<TaskEntity> {
    const task = await this.findOne(id);
    Object.assign(task, dto);
    return this.repo.save(task);
  }

  async remove(id: string): Promise<void> {
    const task = await this.findOne(id);
    await this.repo.softRemove(task);
  }
}
