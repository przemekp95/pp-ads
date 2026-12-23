import { synthesize } from "./stack.mjs";
const assembly = synthesize("cdk.out");
for (const stack of assembly.stacks)
  console.log(
    stack.environment.region,
    stack.templateFile,
    Object.keys(stack.template.Resources).length,
  );
