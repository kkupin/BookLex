namespace BookLex.Services;

/// <summary>Настройки секции "Translation" в appsettings.json.</summary>
public class TranslationOptions
{
    public const string Section = "Translation";

    /// <summary>Язык оригинала (книги).</summary>
    public string SourceLanguage { get; set; } = "en";

    /// <summary>Язык перевода по умолчанию.</summary>
    public string TargetLanguage { get; set; } = "uk";

    /// <summary>Порядок провайдеров: GoogleFree, MyMemory, LibreTranslate. Берётся первый, кто ответил.</summary>
    public string[] Providers { get; set; } = ["GoogleFree", "MyMemory"];

    /// <summary>Необязательно: email для MyMemory — поднимает дневной лимит с 5 000 до 50 000 символов.</summary>
    public string? MyMemoryEmail { get; set; }

    /// <summary>Необязательно: адрес своего LibreTranslate (например, http://localhost:5000).</summary>
    public string? LibreTranslateUrl { get; set; }
    public string? LibreTranslateApiKey { get; set; }
}
