using System.Security.Claims;
using BookLex.Models;
using BookLex.Services;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.Extensions.Options;

namespace BookLex.Controllers;

[AllowAnonymous]
public class AccountController(UserStore users, IOptions<AuthOptions> options) : Controller
{
    private bool AllowRegistration => options.Value.AllowRegistration;

    [HttpGet("/login")]
    public IActionResult Login(string? returnUrl)
    {
        if (User.Identity?.IsAuthenticated == true) return LocalRedirect("/");
        return View(new AuthForm { ReturnUrl = returnUrl, Remember = true, AllowRegistration = AllowRegistration });
    }

    [HttpPost("/login"), EnableRateLimiting("login")]
    public async Task<IActionResult> Login(AuthForm form)
    {
        form.AllowRegistration = AllowRegistration;
        var password = form.Password ?? "";
        var user = users.FindByEmail(form.Email ?? "");

        if (user is null) PasswordHasher.BurnTime(password);
        if (user is null || !PasswordHasher.Verify(password, user.PasswordHash))
        {
            form.Password = null;
            form.Error = "Невірний email або пароль";
            return View(form);
        }

        await SignIn(user, form.Remember);
        return LocalRedirect(Url.IsLocalUrl(form.ReturnUrl) ? form.ReturnUrl! : "/");
    }

    [HttpGet("/register")]
    public IActionResult Register()
    {
        if (!AllowRegistration) return RedirectToAction(nameof(Login));
        if (User.Identity?.IsAuthenticated == true) return LocalRedirect("/");
        return View(new AuthForm { Remember = true, AllowRegistration = true });
    }

    [HttpPost("/register"), EnableRateLimiting("login")]
    public async Task<IActionResult> Register(AuthForm form)
    {
        if (!AllowRegistration) return RedirectToAction(nameof(Login));
        form.AllowRegistration = true;

        if (form.Password != form.ConfirmPassword)
        {
            form.Password = form.ConfirmPassword = null;
            form.Error = "Паролі не збігаються";
            return View(form);
        }

        var (user, error) = users.Create(form.Email ?? "", form.Password ?? "");
        if (user is null)
        {
            form.Password = form.ConfirmPassword = null;
            form.Error = error;
            return View(form);
        }

        await SignIn(user, form.Remember);
        return LocalRedirect("/");
    }

    [HttpPost("/logout")]
    public async Task<IActionResult> Logout()
    {
        await HttpContext.SignOutAsync(CookieAuthenticationDefaults.AuthenticationScheme);
        return LocalRedirect("/login");
    }

    private Task SignIn(AppUser user, bool remember)
    {
        var identity = new ClaimsIdentity(
            [new Claim(ClaimTypes.NameIdentifier, user.Id.ToString("N")), new Claim(ClaimTypes.Name, user.Email)],
            CookieAuthenticationDefaults.AuthenticationScheme);
        return HttpContext.SignInAsync(CookieAuthenticationDefaults.AuthenticationScheme,
            new ClaimsPrincipal(identity),
            new AuthenticationProperties { IsPersistent = remember });
    }
}
