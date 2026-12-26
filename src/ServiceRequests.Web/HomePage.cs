using System.Security.Cryptography;
using System.Text;
using Microsoft.Net.Http.Headers;
using ServiceRequests.Web.Data;

namespace ServiceRequests.Web;

/// <summary>
/// Serves index.html with the one sentence that depends on this server: what happens to
/// old rows. The page and the cleaner get the same setting, so the page can't promise
/// a deletion that never runs.
/// </summary>
public static class HomePage
{
    private const string Placeholder = "{{old-rows}}";
    private const string Kept = "Bu kurulumda kayıtlar kendiliğinden silinmez.";
    private static readonly string Deleted =
        $"{ExpiredRequestCleaner.Retention.Days} günden eski kayıtlar, sunucu açıkken saatte bir silinir.";

    public static void MapHomePage(this WebApplication app, bool deletesOldRequests)
    {
        using var reader = new StreamReader(app.Environment.WebRootFileProvider.GetFileInfo("index.html").CreateReadStream());
        var page = Encoding.UTF8.GetBytes(reader.ReadToEnd().Replace(Placeholder, deletesOldRequests ? Deleted : Kept));
        var tag = new EntityTagHeaderValue($"\"{Convert.ToHexStringLower(SHA256.HashData(page))[..16]}\"");

        // Endpoints come before static files, so the file with the placeholder is never sent as it is.
        foreach (var address in new[] { "/", "/index.html" })
        {
            app.MapMethods(address, [HttpMethods.Get, HttpMethods.Head], (HttpContext context) =>
            {
                context.Response.Headers.CacheControl = "no-cache"; // as for the other files
                return Results.File(page, "text/html; charset=utf-8", entityTag: tag);
            });
        }
    }
}
