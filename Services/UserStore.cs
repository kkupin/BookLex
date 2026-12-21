using System.Net.Mail;
using System.Text.Json;
using Microsoft.Extensions.Options;

namespace BookLex.Services;

public class AppUser
{
    public Guid Id { get; set; }
    public string Email { get; set; } = "";
    public string PasswordHash { get; set; } = "";
    public DateTime CreatedAt { get; set; }
}

/// <summary>
/// Хранилище пользователей в JSON-файле (App_Data/users.json): без БД и NuGet-пакетов.
/// Для большого числа пользователей замените реализацию на EF Core/Identity — интерфейс методов простой.
/// </summary>
public class UserStore
{
    private readonly string _path;
    private readonly object _lock = new();
    private readonly List<AppUser> _users;

    public UserStore(IOptions<AuthOptions> options, IHostEnvironment env)
    {
        var dir = options.Value.ResolveDir(env.ContentRootPath);
        Directory.CreateDirectory(dir);
        _path = Path.Combine(dir, "users.json");
        _users = File.Exists(_path)
            ? JsonSerializer.Deserialize<List<AppUser>>(File.ReadAllText(_path)) ?? []
            : [];
    }

    public static string Normalize(string email) => (email ?? "").Trim().ToLowerInvariant();

    public AppUser? FindByEmail(string email)
    {
        var e = Normalize(email);
        lock (_lock) return _users.FirstOrDefault(u => u.Email == e);
    }

    public AppUser? FindById(Guid id)
    {
        lock (_lock) return _users.FirstOrDefault(u => u.Id == id);
    }

    public (AppUser? User, string? Error) Create(string email, string password)
    {
        var e = Normalize(email);
        if (e.Length > 254 || !MailAddress.TryCreate(e, out var addr) || addr.Address != e)
            return (null, "Вкажіть коректний email");
        if (password is null || password.Length < 8) return (null, "Пароль має містити щонайменше 8 символів");
        if (password.Length > 128) return (null, "Пароль занадто довгий");

        var hash = PasswordHasher.Hash(password); // дорогая операция — вне lock
        lock (_lock)
        {
            if (_users.Any(u => u.Email == e)) return (null, "Користувач із таким email уже існує");
            var user = new AppUser { Id = Guid.NewGuid(), Email = e, PasswordHash = hash, CreatedAt = DateTime.UtcNow };
            _users.Add(user);
            Save();
            return (user, null);
        }
    }

    private void Save()
    {
        var tmp = _path + ".tmp";
        File.WriteAllText(tmp, JsonSerializer.Serialize(_users, new JsonSerializerOptions { WriteIndented = true }));
        File.Move(tmp, _path, overwrite: true); // атомарная замена файла
    }
}
