import { localRuntime } from '../src/runtime.ts';
import { seedDemo } from '../src/demo.ts';
try {
  const result=await seedDemo(process.argv[2]??localRuntime().origin,process.env.DEMO_ACCESS_CODE);
  console.log(`Made-up guests: ${result.created} created, ${result.skipped} already present. Existing guests and staff actions were preserved.`);
} catch(error) { console.error('Demo setup FAILED.',error instanceof Error?error.message:'Unknown error'); process.exitCode=1; }
