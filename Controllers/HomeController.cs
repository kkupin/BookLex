using Microsoft.AspNetCore.Mvc;

namespace BookLex.Controllers;

public class HomeController : Controller
{
    [HttpGet("/")]
    public IActionResult Index() => View();

    [HttpGet("/reader")]
    public IActionResult Reader() => View();

    [HttpGet("/words")]
    public IActionResult Words() => View();
}
