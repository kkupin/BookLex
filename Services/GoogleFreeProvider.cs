using System.Text.Json;
using BookLex.Models;

namespace BookLex.Services;

/// <summary>
/// Бесплатный неофициальный endpoint Google Translate (client=gtx). Без ключа, хорошее качество,
/// для слов отдаёт ещё и варианты перевода по частям речи. Официально не гарантируется —
/// поэтому в цепочке есть запасные провайдеры. Для продакшена с большой нагрузкой
/// замените на Google Cloud Translation / DeepL.
/// </summary>
public class GoogleFreeProvider(IHttpClientFactory factory, ILogger<GoogleFreeProvider> log) : ITranslationProvider
{
    public const string Client = "google";
    public string Name => "GoogleFree";

    public async Task<ProviderResult?> TranslateAsync(string text, string from, string to, CancellationToken ct)
    {
        try
        {
            var http = factory.CreateClient(Client);
            var url = "https://translate.googleapis.com/translate_a/single?client=gtx" +
                      $"&sl={Uri.EscapeDataString(from)}&tl={Uri.EscapeDataString(to)}" +
                      $"&dt=t&dt=bd&q={Uri.EscapeDataString(text)}";

            using var resp = await http.GetAsync(url, ct);
            if (!resp.IsSuccessStatusCode) return null;

            await using var stream = await resp.Content.ReadAsStreamAsync(ct);
            using var doc = await JsonDocument.ParseAsync(stream, cancellationToken: ct);
            var root = doc.RootElement;
            if (root.ValueKind != JsonValueKind.Array || root.GetArrayLength() == 0) return null;

            // root[0] = [[перевод, оригинал, ...], ...] — предложение может быть разбито на сегменты
            var translation = new System.Text.StringBuilder();
            if (root[0].ValueKind == JsonValueKind.Array)
                foreach (var seg in root[0].EnumerateArray())
                    if (seg.ValueKind == JsonValueKind.Array && seg.GetArrayLength() > 0 &&
                        seg[0].ValueKind == JsonValueKind.String)
                        translation.Append(seg[0].GetString());

            var main = translation.ToString().Trim();
            if (main.Length == 0) return null;

            // root[1] = словарные варианты: [[часть речи, [перевод1, перевод2...], ...], ...]
            var alts = new List<string>();
            if (root.GetArrayLength() > 1 && root[1].ValueKind == JsonValueKind.Array)
            {
                foreach (var entry in root[1].EnumerateArray())
                {
                    if (entry.ValueKind != JsonValueKind.Array || entry.GetArrayLength() < 2) continue;
                    if (entry[1].ValueKind != JsonValueKind.Array) continue;
                    foreach (var t in entry[1].EnumerateArray())
                    {
                        var s = t.ValueKind == JsonValueKind.String ? t.GetString() : null;
                        if (!string.IsNullOrWhiteSpace(s) &&
                            !s.Equals(main, StringComparison.OrdinalIgnoreCase) &&
                            !alts.Contains(s, StringComparer.OrdinalIgnoreCase))
                            alts.Add(s);
                    }
                }
            }

            return new ProviderResult(main, alts.Take(6).ToList());
        }
        catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException or JsonException)
        {
            log.LogWarning(ex, "GoogleFree translate failed");
            return null;
        }
    }
}
