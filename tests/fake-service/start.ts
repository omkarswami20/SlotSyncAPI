import { FakeService } from './fake-service.ts';

// For browser tests: `node tests/fake-service/start.ts [port]`. The key is FAKE_KEY.
const url = await new FakeService().listen(Number(process.argv[2] ?? 4100));
console.log(`Fake notification service on ${url}`);
