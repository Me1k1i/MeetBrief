using Microsoft.AspNetCore.DataProtection;

namespace MeetBrief.Core;

public static class ProviderSecret
{
    public static IDataProtector Create(bool readOnly)
    {
        var provider = DataProtectionProvider.Create(new DirectoryInfo("/run/provider"), builder =>
        {
            builder.SetApplicationName("MeetBrief.Provider");
            if (readOnly) builder.DisableAutomaticKeyGeneration();
        });

        return provider.CreateProtector("OpenAI.Key.v1");
    }
}
