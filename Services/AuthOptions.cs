namespace BookLex.Services;

/// <summary>Секция "Auth" в appsettings.json.</summary>
public class AuthOptions
{
    public const string Section = "Auth";

    /// <summary>false — закрыть регистрацию (например, после создания своего аккаунта на публичном хостинге).</summary>
    public bool AllowRegistration { get; set; } = true;

    /// <summary>Папка с users.json и ключами защиты cookie. В Docker монтируйте как volume.</summary>
    public string DataDir { get; set; } = "App_Data";

    public string ResolveDir(string contentRoot) =>
        Path.IsPathRooted(DataDir) ? DataDir : Path.Combine(contentRoot, DataDir);
}
