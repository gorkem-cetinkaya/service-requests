using Npgsql;
using ServiceRequests.Web.Requests;

namespace ServiceRequests.Web.Data;

public sealed class PostgresServiceRequestStore(NpgsqlDataSource dataSource) : IServiceRequestStore
{
    // Values are sent as parameters, never concatenated into the SQL text.
    // id and created_at are filled in by the database defaults.
    private const string InsertSql = """
        INSERT INTO service_requests (name, email, service, description)
        VALUES (@name, @email, @service, @description)
        RETURNING id, created_at
        """;

    private const string DeleteSql = "DELETE FROM service_requests WHERE created_at < now() - @age";

    public async Task<StoredRequest> InsertAsync(ServiceRequestInput request, CancellationToken cancellationToken)
    {
        await using var connection = await dataSource.OpenConnectionAsync(cancellationToken);
        await using var transaction = await connection.BeginTransactionAsync(cancellationToken);

        await using var command = new NpgsqlCommand(InsertSql, connection, transaction);
        command.Parameters.AddWithValue("name", request.Name);
        command.Parameters.AddWithValue("email", request.Email);
        command.Parameters.AddWithValue("service", request.Service);
        command.Parameters.AddWithValue("description", request.Description);

        StoredRequest stored;
        await using (var reader = await command.ExecuteReaderAsync(cancellationToken))
        {
            await reader.ReadAsync(cancellationToken);
            stored = new StoredRequest(reader.GetGuid(0), reader.GetFieldValue<DateTimeOffset>(1));
        }

        // The id leaves this method only after COMMIT succeeds.
        await transaction.CommitAsync(cancellationToken);
        return stored;
    }

    public async Task<int> DeleteOlderThanAsync(TimeSpan age, CancellationToken cancellationToken)
    {
        await using var command = dataSource.CreateCommand(DeleteSql);
        command.Parameters.AddWithValue("age", age);
        return await command.ExecuteNonQueryAsync(cancellationToken);
    }
}
