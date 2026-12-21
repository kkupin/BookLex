using System.Text.Json;
using BookLex.Models;
using Microsoft.Extensions.Options;

namespace BookLex.Services;

/// <summary>
/// MyMemory (api.mymemory.translated.net) — официальный бесплатный API без ключа:
/// ~5 000 символов в день, с параметром email — ~50 000. Лимит одного запроса — 500 байт.
/// </summary>
public class MyMemoryProvider(IHttpClientFactory factory, IOptions<TranslationOptions> options, ILogger<MyMemoryProvider> log)
    : ITranslationProvider
{
    public const string Client = "mymemory";
    public string Name => "MyMemory";

    public async Task<ProviderResult?> TranslateAsync(string text, string from, string to, CancellationToken ct)
    {
        if (System.Text.Encoding.UTF8.GetByteCount(text) > 500) return null;

        try
        {
            var http = factory.CreateClient(Client);
            var url = $"https://api.mymemory.translated.net/get?q={Uri.EscapeDataString(text)}" +
                      $"&langpair={Uri.EscapeDataString(from)}|{Uri.EscapeDataString(to)}";
            if (!string.IsNullOrWhiteSpace(options.Value.MyMemoryEmail))
                url += "&de=" + Uri.EscapeDataString(options.Value.MyMemoryEmail);

            using var resp = await http.GetAsync(url, ct);
            if (!resp.IsSuccessStatusCode) return null;

            await using var stream = await resp.Content.ReadAsStreamAsync(ct);
            using var doc = await JsonDocument.ParseAsync(stream, cancellationToken: ct);
            var root = doc.RootElement;

            var status = root.TryGetProperty("responseStatus", out var st)
                ? (st.ValueKind == JsonValueKind.Number ? st.GetInt32() : int.TryParse(st.GetString(), out var n) ? n : 0)
                : 0;
            if (status != 200) return null;

            var main = root.GetProperty("responseData").GetProperty("translatedText").GetString()?.Trim();
            if (string.IsNullOrEmpty(main) || main.StartsWith("MYMEMORY WARNING", StringComparison.OrdinalIgnoreCase))
                return null;

            var alts = new List<string>();
            if (root.TryGetProperty("matches", out var matches) && matches.ValueKind == JsonValueKind.Array)
            {
                foreach (var m in matches.EnumerateArray())
                {
                    var t = m.TryGetProperty("translation", out var tr) ? tr.GetString()?.Trim() : null;
                    if (!string.IsNullOrEmpty(t) && t.Length <= 40 &&
                        !t.Equals(main, StringComparison.OrdinalIgnoreCase) &&
                        !alts.Contains(t, StringComparer.OrdinalIgnoreCase))
                        alts.Add(t);
                }
            }

            return new ProviderResult(main, alts.Take(4).ToList());
        }
        catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException or JsonException or KeyNotFoundException)
        {
            log.LogWarning(ex, "MyMemory translate failed");
            return null;
        }
    }
}
