using System.Threading.RateLimiting;
using BookLex.Services;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.HttpOverrides;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.StaticFiles;
using Microsoft.AspNetCore.DataProtection;

var builder = WebApplication.CreateBuilder(args);

var authOpt = builder.Configuration.GetSection(AuthOptions.Section).Get<AuthOptions>() ?? new AuthOptions();
var dataDir = authOpt.ResolveDir(builder.Environment.ContentRootPath);

builder.Services.AddControllersWithViews(o => o.Filters.Add(new AutoValidateAntiforgeryTokenAttribute()));
builder.Services.AddMemoryCache(o => o.SizeLimit = 20_000); // кэш переводов живёт в памяти
builder.Services.AddResponseCompression(o => o.EnableForHttps = true);

builder.Services.Configure<TranslationOptions>(builder.Configuration.GetSection(TranslationOptions.Section));
builder.Services.Configure<AuthOptions>(builder.Configuration.GetSection(AuthOptions.Section));

// ---------- авторизация: cookie + хранилище пользователей в JSON ----------
builder.Services.AddSingleton<UserStore>();
builder.Services.AddDataProtection()
    .SetApplicationName("BookLex")
    .PersistKeysToFileSystem(new DirectoryInfo(Path.Combine(dataDir, "keys"))); // чтобы вход переживал перезапуск

builder.Services.AddAuthentication(CookieAuthenticationDefaults.AuthenticationScheme)
    .AddCookie(o =>
    {
        o.LoginPath = "/login";
        o.AccessDeniedPath = "/login";
        o.Cookie.Name = "booklex.auth";
        o.Cookie.HttpOnly = true;
        o.Cookie.SameSite = SameSiteMode.Lax;
        o.Cookie.SecurePolicy = CookieSecurePolicy.SameAsRequest;
        o.ExpireTimeSpan = TimeSpan.FromDays(60);
        o.SlidingExpiration = true;
        o.Events.OnRedirectToLogin = ctx =>
        {
            // для fetch() из JS отдаём 401, а не HTML страницы входа
            if (ctx.Request.Path.StartsWithSegments("/api")) ctx.Response.StatusCode = StatusCodes.Status401Unauthorized;
            else ctx.Response.Redirect(ctx.RedirectUri);
            return Task.CompletedTask;
        };
    });

// всё приложение (страницы и API) закрыто, пока пользователь не вошёл; исключения помечены [AllowAnonymous]
builder.Services.AddAuthorization(o =>
    o.FallbackPolicy = new AuthorizationPolicyBuilder().RequireAuthenticatedUser().Build());

// ---------- внешние API перевода ----------
void AddClient(string name) => builder.Services.AddHttpClient(name, c =>
{
    c.Timeout = TimeSpan.FromSeconds(8);
    c.DefaultRequestHeaders.UserAgent.ParseAdd("Mozilla/5.0 (compatible; BookLex/1.0)");
}).ConfigurePrimaryHttpMessageHandler(() => new SocketsHttpHandler
{
    PooledConnectionLifetime = TimeSpan.FromMinutes(5),
    AutomaticDecompression = System.Net.DecompressionMethods.All
});
AddClient(GoogleFreeProvider.Client);
AddClient(MyMemoryProvider.Client);
AddClient(LibreTranslateProvider.Client);
AddClient(DictionaryService.Client);

builder.Services.AddSingleton<ITranslationProvider, GoogleFreeProvider>();
builder.Services.AddSingleton<ITranslationProvider, MyMemoryProvider>();
builder.Services.AddSingleton<ITranslationProvider, LibreTranslateProvider>();
builder.Services.AddSingleton<TranslationService>();
builder.Services.AddSingleton<DictionaryService>();
builder.Services.AddSingleton<WordLookupService>();

builder.Services.AddRateLimiter(o =>
{
    o.RejectionStatusCode = StatusCodes.Status429TooManyRequests;
    string Ip(HttpContext c) => c.Connection.RemoteIpAddress?.ToString() ?? "anon";
    o.AddPolicy("api", ctx => RateLimitPartition.GetFixedWindowLimiter(Ip(ctx),
        _ => new FixedWindowRateLimiterOptions { PermitLimit = 120, Window = TimeSpan.FromMinutes(1) }));
    // защита входа и регистрации от перебора паролей
    o.AddPolicy("login", ctx => RateLimitPartition.GetFixedWindowLimiter(Ip(ctx),
        _ => new FixedWindowRateLimiterOptions { PermitLimit = 10, Window = TimeSpan.FromMinutes(1) }));
});

builder.Services.Configure<ForwardedHeadersOptions>(o =>
{
    o.ForwardedHeaders = ForwardedHeaders.XForwardedFor | ForwardedHeaders.XForwardedProto;
    o.KnownNetworks.Clear();
    o.KnownProxies.Clear();
});

var app = builder.Build();

app.UseForwardedHeaders();
if (!app.Environment.IsDevelopment())
{
    app.UseExceptionHandler("/error.html");
    app.UseHsts();
}
app.UseResponseCompression();

var types = new FileExtensionContentTypeProvider();
types.Mappings[".webmanifest"] = "application/manifest+json";
app.UseStaticFiles(new StaticFileOptions
{
    ContentTypeProvider = types,
    OnPrepareResponse = ctx =>
    {
        var name = ctx.File.Name;
        var h = ctx.Context.Response.Headers;
        if (name is "sw.js" or "manifest.webmanifest") h.CacheControl = "no-cache";
        else if (ctx.Context.Request.Query.ContainsKey("v")) h.CacheControl = "public,max-age=31536000,immutable"; // файлы с ?v=хеш
        else h.CacheControl = "public,max-age=86400";
    }
});

app.UseRouting();
app.UseRateLimiter();
app.UseAuthentication();
app.UseAuthorization();
app.MapControllers();

app.Run();
