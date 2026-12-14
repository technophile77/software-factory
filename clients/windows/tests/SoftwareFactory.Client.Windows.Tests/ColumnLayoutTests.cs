using System.Windows;
using System.Windows.Controls;
using SoftwareFactory.Client.App;
using SoftwareFactory.Client.Core.Settings;

namespace SoftwareFactory.Client.Windows.Tests;

/// <summary>Column widths move between DataGrids and the settings by stable id, not header text (F-030 FR-13).</summary>
public class ColumnLayoutTests
{
    private static void RunOnStaThread(Action work)
    {
        Exception? failure = null;
        var thread = new Thread(() =>
        {
            try { work(); }
            catch (Exception e) { failure = e; }
        });
        thread.SetApartmentState(ApartmentState.STA);
        thread.Start();
        thread.Join();
        if (failure is not null) System.Runtime.ExceptionServices.ExceptionDispatchInfo.Capture(failure).Throw();
    }

    private static DataGridTextColumn Column(string id, string header, DataGridLength width)
    {
        var c = new DataGridTextColumn { Header = header, Width = width, MinWidth = 50 };
        ColumnLayout.SetId(c, id);
        return c;
    }

    private static (StackPanel Root, DataGrid Grid) Build(string firstHeader)
    {
        var grid = new DataGrid();
        grid.Columns.Add(Column("t.a", firstHeader, new DataGridLength(100)));
        grid.Columns.Add(Column("t.b", "B", new DataGridLength(1, DataGridLengthUnitType.Star)));
        grid.Columns.Add(new DataGridTextColumn { Header = "No id", Width = new DataGridLength(70) });
        return (new StackPanel { Children = { grid } }, grid);
    }

    [Fact]
    public void Apply_SetsSavedWidthsByIdEvenWhenTheHeaderTextChanged_AndLeavesOthersAlone()
    {
        RunOnStaThread(() =>
        {
            var (root, grid) = Build("Renamed header");
            ColumnLayout.Apply(root, new Dictionary<string, SizeSetting>
            {
                ["t.a"] = new(240, false),
                ["t.b"] = new(3, true),
                ["t.unknown"] = new(999, false),
            });

            Assert.Equal(new DataGridLength(240), grid.Columns[0].Width);
            Assert.Equal(new DataGridLength(3, DataGridLengthUnitType.Star), grid.Columns[1].Width);
            Assert.Equal(new DataGridLength(70), grid.Columns[2].Width);
        });
    }

    [Fact]
    public void Apply_RaisesAWidthBelowTheColumnMinimum_AndIgnoresNull()
    {
        RunOnStaThread(() =>
        {
            var (root, grid) = Build("A");
            ColumnLayout.Apply(root, null);
            Assert.Equal(new DataGridLength(100), grid.Columns[0].Width);
            ColumnLayout.Apply(root, new Dictionary<string, SizeSetting> { ["t.a"] = new(5, false) });
            Assert.Equal(new DataGridLength(AppSettings.MinColumnPixels), grid.Columns[0].Width);
        });
    }

    [Fact]
    public void Capture_ReadsBackWhatTheUserLeftAndSkipsColumnsWithoutAnId()
    {
        RunOnStaThread(() =>
        {
            var (root, grid) = Build("A");
            grid.Columns[0].Width = new DataGridLength(180);
            grid.Columns[1].Width = new DataGridLength(2, DataGridLengthUnitType.Star);

            var captured = ColumnLayout.Capture(root);

            Assert.Equal(["t.a", "t.b"], captured.Keys.Order());
            Assert.Equal(new SizeSetting(180, false), captured["t.a"]);
            Assert.Equal(new SizeSetting(2, true), captured["t.b"]);
        });
    }

    [Fact]
    public void CaptureThenApply_RoundTripsThroughTheSettingsFile()
    {
        RunOnStaThread(() =>
        {
            var (root, grid) = Build("A");
            grid.Columns[0].Width = new DataGridLength(222);
            var path = Path.Combine(Path.GetTempPath(), $"sf-cols-{Guid.NewGuid():N}", "settings.json");
            try
            {
                new AppSettings { ColumnWidths = ColumnLayout.Capture(root) }.Save(path);

                var (root2, grid2) = Build("A");
                ColumnLayout.Apply(root2, AppSettings.Load(path).ColumnWidths);

                Assert.Equal(new DataGridLength(222), grid2.Columns[0].Width);
                Assert.Equal(new DataGridLength(1, DataGridLengthUnitType.Star), grid2.Columns[1].Width);
            }
            finally
            {
                Directory.Delete(Path.GetDirectoryName(path)!, recursive: true);
            }
        });
    }
}
