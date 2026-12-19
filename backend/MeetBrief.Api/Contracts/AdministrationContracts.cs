namespace MeetBrief.Api.Contracts;

public record PromptPublication(
    int BaseVersion,
    string AnalysisInclude,
    string AnalysisExclude,
    string MergeInclude,
    string MergeExclude);

public record ProviderOptions(bool Configured, string[] Models, string DefaultModel, int Version);

public record ProviderChange(string? ApiKey, string[] Models, string DefaultModel, int Version, bool? Enabled = null);
