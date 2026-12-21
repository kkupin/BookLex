using System.Text.RegularExpressions;
using BookLex.Models;
using BookLex.Services;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;

namespace BookLex.Controllers;

[ApiController]
[IgnoreAntiforgeryToken] // защита: cookie SameSite=Lax + JSON content-type
[Route("api/translate")]
[EnableRateLimiting("api")]
public partial class TranslateController(WordLookupService words, TranslationService translations) : ControllerBase
{
    [GeneratedRegex(@"^[\p{L}\p{M}'’\-]{1,64}$")]
    private static partial Regex WordRegex();

    /// <summary>GET /api/translate/word?word=proverbial&amp;to=uk</summary>
    [HttpGet("word")]
    public async Task<ActionResult<WordResult>> Word([FromQuery] string word, [FromQuery] string? to, CancellationToken ct)
    {
        word = (word ?? "").Trim();
        if (!WordRegex().IsMatch(word)) return BadRequest(new { error = "Некоректне слово" });

        var result = await words.LookupAsync(word, to, ct);
        if (result is null)
            return StatusCode(StatusCodes.Status502BadGateway, new { error = "Сервіси перекладу тимчасово недоступні" });

        Response.Headers.CacheControl = "private,max-age=86400"; // повторные запросы слова обслуживает кэш браузера
        return Ok(result);
    }

    /// <summary>POST /api/translate/sentence  { "text": "...", "to": "uk" }</summary>
    [HttpPost("sentence")]
    public async Task<ActionResult<SentenceResult>> Sentence([FromBody] SentenceRequest req, CancellationToken ct)
    {
        var text = (req.Text ?? "").Trim();
        if (text.Length is 0 or > 1000) return BadRequest(new { error = "Текст має бути від 1 до 1000 символів" });

        var tr = await translations.TranslateAsync(text, req.To, ct);
        return tr is null
            ? StatusCode(StatusCodes.Status502BadGateway, new { error = "Сервіси перекладу тимчасово недоступні" })
            : Ok(new SentenceResult(text, tr.Value.Result.Translation, tr.Value.Provider));
    }
}
