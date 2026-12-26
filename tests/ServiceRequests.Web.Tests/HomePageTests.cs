using System.Net;
using System.Text.RegularExpressions;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using ServiceRequests.Web.Data;
using ServiceRequests.Web.Requests;

namespace ServiceRequests.Web.Tests;

/// <summary>What the page says must match what the server does.</summary>
public class HomePageTests
{
    [Fact]
    public async Task Home_page_serves_the_three_sheets_and_the_form_with_the_demo_notice()
    {
        var html = await GetHomePageAsync();

        Assert.Single(Regex.Matches(html, "<h1[ >]"));
        foreach (var id in new[] { "talepler", "hizmetler", "kurallar" })
        {
            Assert.Matches($"<section [^>]*id=\"{id}\"", html);
            Assert.Contains($"<a href=\"#{id}\"", html);
        }

        Assert.Contains("""<form id="request-form" class="entry" method="post" action="/api/requests" """, html);
        Assert.Contains("Bu bir demo, gerçek bilgi yazmayın.", html);
    }

    [Fact]
    public async Task Button_stays_off_until_the_script_has_started()
    {
        // Otherwise the browser would send the fields itself, and the API answers that with 415.
        var html = await GetHomePageAsync();

        Assert.Contains("<button type=\"submit\" id=\"submit-button\" disabled>", html);
        Assert.Contains("id=\"form-wait\"", html);
    }

    [Theory]
    [InlineData("workflow-automation", "İş akışı otomasyonu")]
    [InlineData("api-integration", "API ve veri entegrasyonu")]
    [InlineData("ai-triage", "AI destekli talep sınıflandırma")]
    public async Task Each_service_in_the_table_matches_a_form_option(string code, string name)
    {
        var html = await GetHomePageAsync();

        Assert.Contains($"""scope="row">{name}</th>""", html);
        Assert.Contains($"""data-service="{code}">Bunu seç<span class="visually-hidden">: {name}</span>""", html);
        Assert.Contains($"""<option value="{code}">{name}</option>""", html);
    }

    [Fact]
    public async Task Form_options_are_exactly_the_service_codes_the_server_accepts()
    {
        var html = await GetHomePageAsync();

        var optionValues = Regex.Matches(html, """<option value="([^"]+)">""").Select(match => match.Groups[1].Value);
        Assert.Equal(ServiceRequestValidator.ServiceCodes, optionValues);
    }

    [Fact]
    public async Task Limits_on_the_page_are_the_limits_of_the_validator()
    {
        var html = await GetHomePageAsync();

        // Once in the hint of the field, once in the table of rules.
        Assert.Equal(2, Regex.Count(html,
            $"{ServiceRequestValidator.NameMinLength}–{ServiceRequestValidator.NameMaxLength} karakter"));
        Assert.Equal(2, Regex.Count(html,
            $"{ServiceRequestValidator.DescriptionMinLength}–{ServiceRequestValidator.DescriptionMaxLength} karakter"));
        Assert.Contains($"en fazla {ServiceRequestValidator.EmailMaxLength} karakter", html);
    }

    [Theory]
    [InlineData(null, false)]
    [InlineData("false", false)]
    [InlineData("true", true)]
    public async Task Page_promises_to_delete_old_rows_only_where_that_happens(string? setting, bool deletes)
    {
        var settings = new Dictionary<string, string?>();
        if (setting is not null)
        {
            settings["Demo:DeleteOldRequests"] = setting;
        }

        await using var app = new TestApp(new RecordingStore(), settings);
        using var client = app.CreateClient();

        foreach (var address in new[] { "/", "/index.html" })
        {
            var html = await client.GetStringAsync(address);

            // Once before the fields, once in the rules.
            Assert.Equal(deletes ? 2 : 0, Regex.Count(html,
                $"{ExpiredRequestCleaner.Retention.Days} günden eski kayıtlar, sunucu açıkken saatte bir silinir\\."));
            Assert.Equal(deletes ? 0 : 2, Regex.Count(html, "Bu kurulumda kayıtlar kendiliğinden silinmez\\."));
            Assert.DoesNotContain("{{", html);
        }

        Assert.Equal(TimeSpan.FromHours(1), ExpiredRequestCleaner.Interval);
        Assert.Equal(deletes, app.Services.GetServices<IHostedService>().OfType<ExpiredRequestCleaner>().Any());
    }

    [Fact]
    public async Task Unchanged_page_is_not_sent_again()
    {
        await using var app = new TestApp(new RecordingStore());
        using var client = app.CreateClient();
        var first = await client.GetAsync("/");

        var request = new HttpRequestMessage(HttpMethod.Get, "/");
        request.Headers.IfNoneMatch.Add(first.Headers.ETag!);

        Assert.Equal(HttpStatusCode.NotModified, (await client.SendAsync(request)).StatusCode);
    }

    [Theory]
    [InlineData("/")]
    [InlineData("/app.js")]
    [InlineData("/sheet.js")]
    [InlineData("/validation.js")]
    [InlineData("/styles.css")]
    [InlineData("/icon.svg")]
    [InlineData("/og.png")]
    [InlineData("/fonts/archivo-latin.woff2")]
    [InlineData("/fonts/archivo-latin-ext.woff2")]
    public async Task Static_files_must_be_revalidated_by_the_browser(string path)
    {
        await using var app = new TestApp(new RecordingStore());
        using var client = app.CreateClient();

        var response = await client.GetAsync(path);

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.True(response.Headers.CacheControl?.NoCache, $"Expected Cache-Control: no-cache for {path}.");
    }

    private static async Task<string> GetHomePageAsync()
    {
        await using var app = new TestApp(new RecordingStore());
        using var client = app.CreateClient();
        return await client.GetStringAsync("/");
    }
}
