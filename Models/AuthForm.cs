namespace BookLex.Models;

public class AuthForm
{
    public string? Email { get; set; }
    public string? Password { get; set; }
    public string? ConfirmPassword { get; set; }
    public bool Remember { get; set; }
    public string? ReturnUrl { get; set; }
    public string? Error { get; set; }
    public bool AllowRegistration { get; set; }
}
