# NestJS for someone who knows Express

NestJS is **Express with a structure imposed on top** (it runs on Express here, via `@nestjs/platform-express`).
Everything you know still applies: requests, middleware, `req`/`res`, status codes, `app.use(cookieParser())`.
What Nest adds is a way to organise code: classes with decorators, and a **dependency-injection container**
that creates and connects those classes for you.

Examples below are real code from this repo.

## 1. The same endpoint in both worlds

Express:
```js
const router = express.Router()
router.post('/api/sessions/:id/pause', authMiddleware, async (req, res, next) => {
  try {
    res.json(await sessionsService.control(req.user.id, req.params.id, { type: 'PAUSE' }))
  } catch (e) { next(e) }
})
```

Nest (`apps/api/src/sessions/sessions.controller.ts`):
```ts
@Controller('api/sessions')        // route prefix
@UseGuards(AuthGuard)              // "middleware" that can reject: runs before every handler here
export class SessionsController {
  constructor(private readonly sessions: SessionsService) {}   // injected, you never call `new`

  @Post(':id/pause')
  @HttpCode(200)
  pause(@CurrentUserId() userId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.sessions.control(userId, id, { type: 'PAUSE' }, 'streamer pressed Pause')
  }
}
```
Differences worth noticing:
- The handler **returns** a value (or a promise); Nest serialises it to JSON. You rarely touch `res`.
- Input comes from **parameter decorators** (`@Param`, `@Body`, `@Query`, `@Req`) instead of reading `req` yourself, and **pipes** validate/transform them (`ParseUUIDPipe` rejects a non-UUID with 400 before your code runs).
- No `try/catch` + `next(e)`: **throw** and an *exception filter* turns the error into a response.

## 2. The building blocks

| Nest concept | Express analogy | In this repo |
| --- | --- | --- |
| **Module** (`@Module`) | a folder/feature that groups routes + services | `SessionsModule`, `YoutubeModule`, `GameModule` … wired together in `app.module.ts` |
| **Controller** (`@Controller`) | a router + handlers | `*.controller.ts` |
| **Provider / Service** (`@Injectable`) | a plain class or module of functions, but created by the container | `SessionsService`, `YoutubeService`, `EventBus`, `ChatIngestionService` |
| **Dependency injection** | passing dependencies by hand / `require` singletons | constructor parameters |
| **Guard** (`CanActivate`) | auth middleware that returns allow/deny | `AuthGuard`, `RateLimitGuard` |
| **Pipe** (`PipeTransform`) | validation/parsing of one argument | `ZodValidationPipe(schema)`, `ParseUUIDPipe` |
| **Exception filter** | the error-handling middleware `(err, req, res, next)` | `DomainExceptionFilter` (domain errors → 404/409) |
| **Interceptor** | middleware that wraps the handler (before and after) | not used here |
| **Middleware** | Express middleware, unchanged | `app.use(...)` calls in `create-app.ts` (headers, CSRF, cookies) |
| **Gateway** (`@WebSocketGateway`) | a `ws` server with handlers | `gateway/realtime.gateway.ts` |
| **Lifecycle hooks** | `server.on('close')`, startup code | `onModuleInit`, `onApplicationBootstrap`, `onModuleDestroy` |

Request pipeline order: **middleware → guards → (interceptors) → pipes → handler → (interceptors) → exception filter**.

## 3. Dependency injection, the part that feels like magic

You declare what a class needs in its constructor; Nest builds it and everything it needs, once, and shares
the instance (a singleton by default).

```ts
@Injectable()
export class SessionsService {
  constructor(
    private readonly prisma: PrismaService,        // the container finds the provider with this class as its token
    private readonly state: SessionStateService,
    private readonly orchestrator: OrchestratorService,
    private readonly audit: AuditService,
  ) {}
}
```

How does Nest know what to inject? TypeScript's `emitDecoratorMetadata` writes the constructor parameter types
into the compiled output, and Nest reads them at runtime. **That is why this project compiles with SWC
(`@swc-node/register`, `unplugin-swc`):** esbuild/Vite do not emit that metadata, so a plain Vitest run would
inject `undefined`.

### Providers that aren't classes: tokens and factories
Things like config, or classes from our `game-core` package (which knows nothing about Nest) are registered
by hand. See `apps/api/src/game/game.module.ts`:
```ts
providers: [
  { provide: GameManager, inject: [PrismaService, ROUND_TIMER],
    useFactory: (prisma, timer) => new GameManager(prisma, timer) },
]
```
"When someone asks for `GameManager`, call this function with those dependencies." Plain values use a
`Symbol` as the token: `APP_CONFIG`, `EVENT_CHANNEL`, `ORCHESTRATOR_OPTIONS`, and `@Inject(APP_CONFIG)` asks for them.

### Modules and visibility
By default a provider is only visible inside its module; other modules must `import` that module, and the
module must `exports` the provider. In this repo the infrastructure modules are marked **`@Global()`**
(`PrismaModule`, `RedisModule`, `AuthModule`, `GameModule`, `SecurityModule`, …), so any class can inject
`PrismaService` without importing anything. That is convenient for an app this size; larger apps usually
avoid it.

### Dynamic modules
`AppModule.forRoot(options)` returns a module *built at runtime* from options (config, test overrides). That
is how tests start the app with a fake Lichess URL and a random rate-limit prefix, with no global state.

## 4. Request lifecycle in this app, step by step

`POST /api/sessions/:id/pause` with a cookie:

1. Express middleware from `create-app.ts`: security headers → `cookieParser` → CSRF origin check → CORS.
2. Global guard `RateLimitGuard` (registered via `APP_GUARD`): Redis counter for this user; 429 if exceeded.
3. Controller-level `AuthGuard`: verifies the JWT, puts `req.user`; throws `UnauthorizedException` → 401.
4. Pipes: `ParseUUIDPipe` checks `:id`.
5. Handler → `SessionsService.control` → `findOwned` (404 if not yours) → state machine → database.
6. Return value → JSON. If something threw: `DomainExceptionFilter` maps game-core errors (`InvalidTransitionError` → 409, not found → 404); unknown errors become a generic 500 with no details.

## 5. Validation with Zod instead of class-validator
Nest tutorials use `class-validator` DTO classes. This project shares **Zod schemas** between server and web,
so validation is a tiny pipe:
```ts
@Post()
create(@Body(new ZodValidationPipe(CreateSessionRequestSchema)) body: CreateSessionRequest) { … }
```
The schema lives in `packages/contracts`, the web client uses the same one to parse responses.

## 6. WebSockets
`@WebSocketGateway({ path: '/ws' })` with the `ws` adapter (`WsAdapter`, not Socket.IO). Handlers are
`@SubscribeMessage('subscribe')`; the client sends `{"event":"subscribe","data":{...}}`. `handleConnection`
authenticates; the gateway listens to the `EventBus` and forwards events to subscribed sockets.

## 7. Lifecycle and background work
Nest is also a place to run long-lived things, not just handle requests:
- `OrchestratorService.onApplicationBootstrap()` starts the game loop and subscribes to session transitions.
- `EventBus.onModuleInit()` opens the Redis subscriber; `onModuleDestroy()` closes it.
- `app.enableShutdownHooks()` makes SIGTERM run the `onModuleDestroy` hooks (clean container stops).

Design choice to know: the **game loop itself (`game-loop.ts`) is not a Nest class**. It is plain TypeScript that
receives its dependencies in a constructor, and `OrchestratorService` is the thin Nest wrapper that builds it.
The same goes for everything in `packages/game-core`. This keeps the important logic framework-free and easy
to test; Nest is only the wiring layer.

## 8. Testing Nest
Each integration test boots the *real* app:
```ts
const app = await startTestApp({ config: testConfig({ LICHESS_BOT_TOKEN: mock.token, LICHESS_BASE_URL: mock.url }) })
await request(app.url).post('/api/sessions').set('Authorization', `Bearer ${token}`).send({ mode: 'DEMOCRACY' })
const prisma = app.app.get(PrismaService)    // reach into the container to inspect or stub things
```
`app.app.get(Token)` is how a test grabs any provider; `vi.spyOn(app.app.get(AuditService), 'record')` stubs
one. See `apps/api/src/__tests__/test-app.ts`.

## 9. Express habits → Nest equivalents (cheat sheet)

| You would write in Express | In Nest |
| --- | --- |
| `app.use(mw)` | `app.use(mw)` in `create-app.ts` (unchanged), or a guard/interceptor |
| `req.params.id` | `@Param('id') id` |
| `req.body` | `@Body() body` |
| `req.query.x` | `@Query('x') x` |
| `res.status(201).json(x)` | `return x` with `@HttpCode(201)` (POST defaults to 201) |
| `next(err)` / error middleware | `throw new HttpException(...)` + exception filter |
| `req.user = …` in auth middleware | guard sets `req.user`; a custom decorator reads it (`@CurrentUserId()`) |
| `require('./db')` singleton | `constructor(private readonly prisma: PrismaService)` |
| `process.on('SIGTERM', …)` | `onModuleDestroy` + `enableShutdownHooks()` |
| `module.exports = router` | `@Module({ controllers: [...] })` |

## 10. Common gotchas
- **Forgetting `@Injectable()` or the provider entry**: error `Nest can't resolve dependencies of X (?)`. The `?` marks the missing one.
- **Circular dependencies** between modules or services; solved with `forwardRef`, but better by restructuring (this repo avoids them via the port interface `ChatIngestionPort`).
- **Imports must end in `.js`** in this ESM project even though files are `.ts`.
- **Decorator metadata** needs SWC or `tsc`; if a dependency arrives `undefined`, check the test/Vitest config.
- **Guards run before pipes**: an unauthenticated user gets 401 before validation errors.
- Providers are singletons: do not keep per-request state in a service field.

## 11. Where to read in this repo, in order
1. `apps/api/src/main.ts` → `create-app.ts` (boot, middleware)
2. `app.module.ts` (the module tree) and `game/game.module.ts` (factory providers)
3. `sessions/sessions.controller.ts` + `sessions.service.ts` (a full vertical slice)
4. `auth/auth.guard.ts`, `common/zod-validation.pipe.ts`, `common/domain-exception.filter.ts`
5. `orchestrator/orchestrator.service.ts` (lifecycle hooks, wrapper around plain code)
6. `gateway/realtime.gateway.ts`, `events/event-bus.service.ts`

Official docs worth bookmarking: docs.nestjs.com → *Overview* (Controllers, Providers, Modules, Guards, Pipes,
Exception filters) and *Fundamentals → Custom providers / Lifecycle events*.
