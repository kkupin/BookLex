using System.Text.Json;
using BookLex.Models;
using Microsoft.Extensions.Caching.Memory;

namespace BookLex.Services;

/// <summary>
/// Free Dictionary API (dictionaryapi.dev) — бесплатно и без ключа: транскрипция, аудио произношения,
/// английские определения, примеры, синонимы.
/// </summary>
public class DictionaryService(IHttpClientFactory factory, IMemoryCache cache, ILogger<DictionaryService> log)
{
    public const string Client = "dictionary";
    private static readonly TimeSpan Ttl = TimeSpan.FromHours(24);

    public async Task<DictionaryInfo?> LookupAsync(string word, CancellationToken ct)
    {
        foreach (var candidate in Candidates(word))
        {
            var info = await LookupExactAsync(candidate, ct);
            if (info is not null) return info;
        }
        return null;
    }

    /// <summary>Простейшая лемматизация: running → run, studies → study, played → play.</summary>
    internal static IEnumerable<string> Candidates(string word)
    {
        var w = word.ToLowerInvariant();
        yield return w;

        if (w.EndsWith("ies") && w.Length > 4) yield return w[..^3] + "y";
        if (w.EndsWith("ied") && w.Length > 4) yield return w[..^3] + "y";
        if (w.EndsWith("es") && w.Length > 3) yield return w[..^2];
        if (w.EndsWith('s') && w.Length > 3) yield return w[..^1];
        if (w.EndsWith("ed") && w.Length > 4)
        {
            yield return w[..^2];
            yield return w[..^1];
            if (w.Length > 5 && w[^3] == w[^4]) yield return w[..^3]; // stopped → stop
        }
        if (w.EndsWith("ing") && w.Length > 5)
        {
            yield return w[..^3];
            yield return w[..^3] + "e";
            if (w[^4] == w[^5]) yield return w[..^4]; // running → run
        }
        if (w.EndsWith("ly") && w.Length > 4) yield return w[..^2];
    }

    private async Task<DictionaryInfo?> LookupExactAsync(string word, CancellationToken ct)
    {
        var key = "dict:" + word;
        if (cache.TryGetValue(key, out DictionaryInfo? cached)) return cached;

        try
        {
            var http = factory.CreateClient(Client);
            using var resp = await http.GetAsync($"https://api.dictionaryapi.dev/api/v2/entries/en/{Uri.EscapeDataString(word)}", ct);
            if (!resp.IsSuccessStatusCode)
            {
                if ((int)resp.StatusCode == 404) cache.Set(key, (DictionaryInfo?)null, new MemoryCacheEntryOptions { AbsoluteExpirationRelativeToNow = Ttl, Size = 1 });
                return null;
            }

            using var doc = JsonDocument.Parse(await resp.Content.ReadAsStringAsync(ct));
            if (doc.RootElement.ValueKind != JsonValueKind.Array) return null;

            string? phonetic = null, audio = null;
            var defs = new List<DefinitionEntry>();
            var syns = new List<string>();

            foreach (var entry in doc.RootElement.EnumerateArray())
            {
                phonetic ??= Str(entry, "phonetic");
                if (entry.TryGetProperty("phonetics", out var phs) && phs.ValueKind == JsonValueKind.Array)
                {
                    foreach (var ph in phs.EnumerateArray())
                    {
                        phonetic ??= Str(ph, "text");
                        var a = Str(ph, "audio");
                        if (!string.IsNullOrEmpty(a)) audio ??= a.StartsWith("//") ? "https:" + a : a;
                    }
                }

                if (!entry.TryGetProperty("meanings", out var meanings) || meanings.ValueKind != JsonValueKind.Array) continue;
                foreach (var m in meanings.EnumerateArray())
                {
                    var pos = Str(m, "partOfSpeech") ?? "";
                    if (m.TryGetProperty("synonyms", out var ms) && ms.ValueKind == JsonValueKind.Array)
                        syns.AddRange(ms.EnumerateArray().Select(x => x.GetString()).Where(x => !string.IsNullOrEmpty(x))!);

                    if (!m.TryGetProperty("definitions", out var ds) || ds.ValueKind != JsonValueKind.Array) continue;
                    foreach (var d in ds.EnumerateArray().Take(2))
                    {
                        var def = Str(d, "definition");
                        if (string.IsNullOrEmpty(def)) continue;
                        defs.Add(new DefinitionEntry(pos, def, Str(d, "example")));
                        if (d.TryGetProperty("synonyms", out var dsyn) && dsyn.ValueKind == JsonValueKind.Array)
                            syns.AddRange(dsyn.EnumerateArray().Select(x => x.GetString()).Where(x => !string.IsNullOrEmpty(x))!);
                    }
                }
            }

            var info = new DictionaryInfo(phonetic, audio, defs.Take(6).ToList(),
                syns.Distinct(StringComparer.OrdinalIgnoreCase).Take(8).ToList());
            cache.Set(key, info, new MemoryCacheEntryOptions { SlidingExpiration = Ttl, Size = 1 });
            return info;
        }
        catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException or JsonException)
        {
            log.LogWarning(ex, "Dictionary lookup failed for {Word}", word);
            return null;
        }
    }

    private static string? Str(JsonElement e, string name) =>
        e.TryGetProperty(name, out var p) && p.ValueKind == JsonValueKind.String ? p.GetString() : null;
}
