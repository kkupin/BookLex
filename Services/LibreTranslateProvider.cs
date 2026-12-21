using System.Net.Http.Json;
using System.Text.Json;
using BookLex.Models;
using Microsoft.Extensions.Options;

namespace BookLex.Services;

/// <summary>
/// LibreTranslate — open-source, можно поднять у себя (docker run -p 5000:5000 libretranslate/libretranslate).
/// Включается, если в настройках задан Translation:LibreTranslateUrl.
/// </summary>
public class LibreTranslateProvider(IHttpClientFactory factory, IOptions<TranslationOptions> options, ILogger<LibreTranslateProvider> log)
    : ITranslationProvider
{
    public const string Client = "libre";
    public string Name => "LibreTranslate";

    public async Task<ProviderResult?> TranslateAsync(string text, string from, string to, CancellationToken ct)
    {
        var baseUrl = options.Value.LibreTranslateUrl;
        if (string.IsNullOrWhiteSpace(baseUrl)) return null;

        try
        {
            var http = factory.CreateClient(Client);
            var body = new Dictionary<string, object?>
            {
                ["q"] = text, ["source"] = from, ["target"] = to, ["format"] = "text", ["alternatives"] = 3,
                ["api_key"] = options.Value.LibreTranslateApiKey
            };
            using var resp = await http.PostAsJsonAsync(baseUrl.TrimEnd('/') + "/translate", body, ct);
            if (!resp.IsSuccessStatusCode) return null;

            using var doc = JsonDocument.Parse(await resp.Content.ReadAsStringAsync(ct));
            var main = doc.RootElement.GetProperty("translatedText").GetString()?.Trim();
            if (string.IsNullOrEmpty(main)) return null;

            var alts = new List<string>();
            if (doc.RootElement.TryGetProperty("alternatives", out var a) && a.ValueKind == JsonValueKind.Array)
                alts.AddRange(a.EnumerateArray().Select(x => x.GetString()).Where(x => !string.IsNullOrWhiteSpace(x))!);

            return new ProviderResult(main, alts);
        }
        catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException or JsonException or KeyNotFoundException)
        {
            log.LogWarning(ex, "LibreTranslate failed");
            return null;
        }
    }
}
