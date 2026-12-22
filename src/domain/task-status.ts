import { domainError } from './errors.ts';

/** 任务状态四态值域（PRD-2026-003 BR-013/E-15，globals/domain-model 任务状态机）。 */
export type TaskStatusValue = '待办' | '进行中' | '已完成' | '已取消';

/**
 * BR-014 状态迁移表（恒成立的领域规则）：键=当前状态，值=允许流转到的目标状态。
 * 待办→进行中 ✓、待办→已完成 ✓（直跳）、待办→已取消 ✓、进行中→已完成 ✓、进行中→已取消 ✓；
 * 已完成/已取消为终态 → 任何目标都不在表内（✗）。
 */
export const TRANSITIONS: Readonly<Record<TaskStatusValue, readonly TaskStatusValue[]>> = {
  待办: ['进行中', '已完成', '已取消'],
  进行中: ['已完成', '已取消'],
  已完成: [],
  已取消: [],
};

/** E-16 动态文案：当前状态为「X」，不允许流转到「Y」（业务文案归 domain 规则函数）。 */
export function transitionIllegalMessage(from: TaskStatusValue, to: TaskStatusValue): string {
  return `当前状态为『${from}』，不允许流转到『${to}』`;
}

/**
 * 任务状态值对象：值域校验（create，E-15）+ 宽容解析（parse，T-13 读路径兜底）
 * + 迁移合法性（canTransitionTo/transitionTo，查 TRANSITIONS 迁移表，BR-014）。
 */
export class TaskStatus {
  readonly value: TaskStatusValue;

  /** 新建输入入口：值域严格校验（E-15），非法抛 STATUS_INVALID。 */
  static create(raw: string): TaskStatus {
    const value = raw.trim();
    if (value !== '待办' && value !== '进行中' && value !== '已完成' && value !== '已取消') {
      throw domainError('STATUS_INVALID');
    }
    return new TaskStatus(value);
  }

  /** 读路径宽容解析（T-13）：缺失/值不在四态 → undefined，由调用方按「待办」兜底。 */
  static parse(raw: string | undefined): TaskStatus | undefined {
    const value = (raw ?? '').trim();
    if (value === '') {
      return undefined;
    }
    try {
      return TaskStatus.create(value);
    } catch {
      return undefined;
    }
  }

  /** BR-013：新建任务初始状态恒为「待办」。 */
  static todo(): TaskStatus {
    return new TaskStatus('待办');
  }

  private constructor(value: TaskStatusValue) {
    this.value = value;
  }

  /** 终态判定（BR-014：已完成/已取消不可再流转）。 */
  isTerminal(): boolean {
    return TRANSITIONS[this.value].length === 0;
  }

  /** 迁移合法性查询（BR-014 迁移表）。 */
  canTransitionTo(target: TaskStatus): boolean {
    return TRANSITIONS[this.value].includes(target.value);
  }

  /**
   * 流转到目标状态：合法返回目标实例；非法抛 TRANSITION_ILLEGAL（E-16 动态文案）。
   * 本方法只做规则校验与目标给出，不改任何任务内容——内容替换由 Task.withStatus 承担（T-15）。
   */
  transitionTo(target: TaskStatus): TaskStatus {
    if (!this.canTransitionTo(target)) {
      throw domainError('TRANSITION_ILLEGAL', transitionIllegalMessage(this.value, target.value));
    }
    return target;
  }
}
