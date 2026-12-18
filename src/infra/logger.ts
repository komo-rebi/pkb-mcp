/** console 单行式日志（访谈第 11 题口径：不写文件、不轮转；token 不进日志）。 */
export function log(message: string): void {
  console.log(`[${new Date().toISOString()}] ${message}`);
}

export function logToolCall(tool: string, summary: string, durationMs: number): void {
  log(`tool=${tool} ${summary} 耗时=${durationMs}ms`);
}
