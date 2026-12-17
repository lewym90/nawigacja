# Audyt tras (ręczny, wymaga internetu)

`node test/audit/run.mjs test/audit/pairs.json /tmp/res.json` liczy 55 tras (Lublin, międzymiastowe, Kraków) tą samą ścieżką co aplikacja (`provider.getRoutes`, własny Valhalla) i porównuje z publicznym OSRM.
`python3 test/audit/ana.py /tmp/res.json` wypisuje: trasy dłuższe niż OSRM o >7%, zawracania, łańcuchy łącznic, pętle (ten sam punkt odwiedzony drugi raz), podejrzane czasy oraz wszystkie teksty komunikatów do przejrzenia.
