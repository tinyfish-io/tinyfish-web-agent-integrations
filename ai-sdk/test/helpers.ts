import type { Tool } from "ai";

/** Call a tool's execute function the way the AI SDK does, and return its output. */
export const run = async <Input, Output>(
  tool: Tool<Input, Output>,
  input: Input,
): Promise<Output> => {
  const options = { toolCallId: "call-1", messages: [], context: {} } as unknown as Parameters<
    NonNullable<Tool<Input, Output>["execute"]>
  >[1];
  return (await tool.execute!(input, options)) as Output;
};
