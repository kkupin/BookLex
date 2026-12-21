using System.Threading.RateLimiting;
using BookLex.Services;
using Microsoft.AspNetCore.HttpOverrides;
using Microsoft.AspNetCore.StaticFiles;

var builder = WebApplication.CreateBuilder(args);

builder.Services.AddControllersWithViews();
builder.Services.AddMemoryCache(o => o.SizeLimit = 20_000); // кэш переводов живёт в памяти, БД не нужна
builder.Services.AddResponseCompression();

builder.Services.Configure<TranslationOptions>(builder.Configuration.GetSection(TranslationOptions.Section));

// HttpClient'ы для внешних API (таймаут короткий — перевод должен быть «живым»)
void AddClient(string name) => builder.Services.AddHttpClient(name, c =>
{
    c.Timeout = TimeSpan.FromSeconds(8);
    c.DefaultRequestHeaders.UserAgent.ParseAdd("Mozilla/5.0 (compatible; BookLex/1.0)");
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

// Не больше 120 запросов в минуту с одного IP — защита от злоупотреблений публичным API
builder.Services.AddRateLimiter(o =>
{
    o.RejectionStatusCode = StatusCodes.Status429TooManyRequests;
    o.AddPolicy("api", ctx => RateLimitPartition.GetFixedWindowLimiter(
        ctx.Connection.RemoteIpAddress?.ToString() ?? "anon",
        _ => new FixedWindowRateLimiterOptions { PermitLimit = 120, Window = TimeSpan.FromMinutes(1) }));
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
        // Service Worker и манифест не должны залипать в кэше браузера
        var name = ctx.File.Name;
        ctx.Context.Response.Headers.CacheControl =
            name is "sw.js" or "manifest.webmanifest" ? "no-cache" : "public,max-age=86400";
    }
});

app.UseRouting();
app.UseRateLimiter();
app.MapControllers();

app.Run();
