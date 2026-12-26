using System.Net;

namespace ServiceRequests.Web.Tests;

public class ExpiredRequestCleanerTests
{
    private static readonly Dictionary<string, string?> DeleteOldRequests = new() { ["Demo:DeleteOldRequests"] = "true" };

    [Fact]
    public async Task Nothing_is_deleted_unless_the_configuration_asks_for_it()
    {
        var store = new RecordingStore();
        await using var app = new TestApp(store);
        using var client = app.CreateClient();
        Assert.Equal(HttpStatusCode.OK, (await client.GetAsync("/health")).StatusCode);

        await Task.Delay(TimeSpan.FromMilliseconds(500));

        Assert.False(store.FirstDeletion.Task.IsCompleted);
    }

    [Fact]
    public async Task Requests_older_than_30_days_are_deleted_when_the_app_starts()
    {
        var store = new RecordingStore();
        await using var app = new TestApp(store, DeleteOldRequests);
        using var client = app.CreateClient();

        var age = await store.FirstDeletion.Task.WaitAsync(TimeSpan.FromSeconds(10));

        Assert.Equal(TimeSpan.FromDays(30), age);
    }

    [Fact]
    public async Task A_failed_deletion_does_not_stop_the_app()
    {
        await using var app = new TestApp(new FailingStore(), DeleteOldRequests);
        using var client = app.CreateClient();

        await Task.Delay(TimeSpan.FromMilliseconds(500));

        Assert.Equal(HttpStatusCode.OK, (await client.GetAsync("/health")).StatusCode);
    }
}
