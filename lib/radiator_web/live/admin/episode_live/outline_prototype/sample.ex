defmodule RadiatorWeb.Admin.EpisodeLive.OutlinePrototype.Sample do
  @moduledoc "PROTOTYPE, throwaway. An outline to play with."

  alias RadiatorWeb.Admin.EpisodeLive.OutlinePrototype.Tree

  def rows("empty"), do: []

  def rows(_) do
    Enum.map(
      [
        {0, "Begrüßung"},
        {1, "Wer ist heute dabei?"},
        {1, [["Hausmitteilung:", ["strong"]], [" Der Outliner kommt zurück", []]]},
        {0, "News"},
        {1, "https://elixir-lang.org/blog/"},
        {1,
         [
           ["Ash Framework", ["link:https://ash-hq.org"]],
           [" in der neuen Version, was ändert sich für uns?", []]
         ]},
        {1, "LiveView 1.2 👩‍💻\nColocated Hooks\nColocated CSS\nWas davon nutzen wir schon?"},
        {1, "https://www.phoenixframework.org/blog"},
        {0, [["Hauptthema: Warum sind Outliner so ", []], ["schwer", ["em"]], ["?", []]]},
        {1, "Geschichte"},
        {2, "Workflowy, OmniOutliner, Logseq"},
        {2,
         "Der alte Outliner in Radiator und was daran genervt hat. Das ist mit Absicht ein langer Node, damit man sieht, wie eine Zeile umbricht, wenn sie nicht mehr in die Breite passt."},
        {1, "Zu zweit im selben Node tippen"},
        {2, "Wer gewinnt?"},
        {2, [["git blame", ["code"]], [" für Podcasts", []]]},
        {1, "Demo, falls sie läuft"},
        {0, "Hörerfragen"},
        {1,
         "Kann man damit auch Kapitelmarken setzen?\nFrage kam schon dreimal, unbedingt beantworten."},
        {0, "Verabschiedung"}
      ],
      fn
        {level, text} when is_binary(text) -> Tree.row(Ecto.UUID.generate(), level, [[text, []]])
        {level, runs} -> Tree.row(Ecto.UUID.generate(), level, runs)
      end
    )
  end
end
