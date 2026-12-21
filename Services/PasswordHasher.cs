using System.Security.Cryptography;

namespace BookLex.Services;

/// <summary>PBKDF2-SHA256, 210 000 итераций, соль 16 байт. Формат: v1.итерации.соль.хеш (base64).</summary>
public static class PasswordHasher
{
    private const int Iterations = 210_000;
    private static readonly string Dummy = Hash("dummy-password-for-timing");

    public static string Hash(string password)
    {
        var salt = RandomNumberGenerator.GetBytes(16);
        var hash = Rfc2898DeriveBytes.Pbkdf2(password, salt, Iterations, HashAlgorithmName.SHA256, 32);
        return $"v1.{Iterations}.{Convert.ToBase64String(salt)}.{Convert.ToBase64String(hash)}";
    }

    public static bool Verify(string password, string stored)
    {
        var p = stored.Split('.');
        if (p.Length != 4 || p[0] != "v1" || !int.TryParse(p[1], out var iter)) return false;
        try
        {
            var salt = Convert.FromBase64String(p[2]);
            var expected = Convert.FromBase64String(p[3]);
            var actual = Rfc2898DeriveBytes.Pbkdf2(password, salt, iter, HashAlgorithmName.SHA256, expected.Length);
            return CryptographicOperations.FixedTimeEquals(actual, expected);
        }
        catch (FormatException) { return false; }
    }

    /// <summary>Тратит столько же времени, сколько реальная проверка — чтобы нельзя было перебирать email'ы по времени ответа.</summary>
    public static void BurnTime(string password) => Verify(password, Dummy);
}
