# Librus MCP Server

## Jako inspirację i bazę pod to repozytorium wykorzystałem: [@smartsoft001/librus-mcp-server](https://www.npmjs.com/package/@smartsoft001/librus-mcp-server)

MCP (Model Context Protocol) server dla Librus API – umożliwia integrację z systemem dziennika elektronicznego Synergia/Librus. Serwer działa jako **aplikacja HTTP z SSE**: wiele użytkowników może się logować (każdy pod swoją nazwą sesji), a klienty MCP (np. Claude Desktop) łączą się przez SSE z wybraną sesją.

## Cechy

- ✅ Autoryzacja z kontem Librus (osobna sesja na użytkownika)
- 📚 Pobieranie ocen
- 📋 Pobieranie nieobecności
- 📅 Pobieranie planu lekcji
- ✉️ Obsługa wiadomości (odbieranie, wysyłanie)
- 📝 Pobieranie prac domowych
- 🎲 Pobranie szczęśliwego numeru
- 🔔 Powiadomienia
- 👥 Lista odbiorców wiadomości
- 📖 Lista przedmiotów

## Wymagania

- Node.js 18+
- npm lub yarn
- Konto Librus/Synergia

## Instalacja

1. **Sklonuj lub wejdź do katalogu projektu:**

```bash
cd librus-mcp
```

2. **Zainstaluj zależności:**

```bash
npm install
```

3. **Skonfiguruj zmienne środowiska:**

```bash
cp .env.example .env
```

Edytuj `.env`:

```env
PORT=[PORT]
NODE_ENV=production
SESSION_SECRET=[SESSION_SECRET]
NOTIFY_PARENT_URL=[URL-POWIADOMIEN]
```

- `[PORT]` – port HTTP (np. `35100`)
- `[SESSION_SECRET]` – opcjonalny klucz; jeśli ustawiony, żądania do `/api/login` i `/api/logout` muszą mieć nagłówek `x-session-secret: [SESSION_SECRET]`
- `[URL-POWIADOMIEN]` – opcjonalny URL do powiadomień. Do powiadomień używam [ntfy.sh](https://ntfy.sh/).Możesz też podać inny endpoint (np. własny serwer).

## Uruchamianie serwera

```bash
npm start
```

Serwer nasłuchuje na porcie z `.env` (lub 3000) i udostępnia endpointy HTTP oraz SSE.

### Tryb development z hot reload

```bash
npm run dev
```

## Jak się łączyć – przepływ

1. **Uruchom serwer** (np. `npm start`).
2. **Zaloguj użytkownika** – wywołaj raz na daną „sesję” (np. jedno dziecko / jedno konto):
   - `POST /api/login`
   - Body (JSON): `username`, `password`, `userId`
   - `userId` to **nazwa sesji** – dowolny identyfikator (np. `janek`, `kasia`), pod którym klient MCP będzie się później łączył.
3. **Połącz klienta MCP (np. Claude Desktop)** z adresem SSE:
   - `GET [URL-SERWERA]/sse?userId=[NAZWA-SESJI]`
   - `[NAZWA-SESJI]` musi być takie samo jak `userId` podane przy logowaniu.

Bez wcześniejszego logowania dla danego `userId` połączenie pod `/sse?userId=...` zwróci błąd `User "..." not logged in. POST /api/login first.`

### Przykład: logowanie (POST /api/login)

```json
{
  "username": "[LOGIN]",
  "password": "[HASLO]",
  "userId": "[NAZWA-SESJI]"
}
```

- `[LOGIN]` – login do Librus (np. adres e-mail)
- `[HASLO]` – hasło do konta Librus
- `[NAZWA-SESJI]` – dowolna nazwa sesji (np. `janek`, `kasia`), używana potem w URL SSE

Jeśli w `.env` ustawisz `SESSION_SECRET`, dodaj nagłówek:

```
x-session-secret: [SESSION_SECRET]
```

### Przykład: wylogowanie (POST /api/logout)

```json
{
  "userId": "[NAZWA-SESJI]"
}
```

(Ten sam nagłówek `x-session-secret` jeśli używasz `SESSION_SECRET`.)

### Czas trwania sesji i odświeżanie

Nie jestem przekonany, jak długo sesja Librus pozostaje ważna. Na wszelki wypadek sesję można **odświeżać CRONem**, np. co godzinę – wywołuj wtedy **POST /api/login** z tym samym `userId` (i tym samym loginem/hasłem). Nowe logowanie **nadpisze** istniejącą sesję dla danego `[NAZWA-SESJI]`, więc nie trzeba wcześniej wywoływać `/api/logout`. Dzięki temu połączenia MCP pod `/sse?userId=...` dalej działają z odświeżonym klientem Librus.

Przykład wywołania (CRON, curl):

```bash
curl -X POST https://librus.[DOMENA].pl/api/login \
  -H "Content-Type: application/json" \
  -H "x-session-secret: [SECRET]" \
  -d '{"username":"[LIBRUS LOGIN]","password":"[LIBRUS PASSWORD]","userId":"[NAZWA-SESJI]"}'
```

(Zastąp `[DOMENA]`, `[SECRET]`, `[LIBRUS LOGIN]`, `[LIBRUS PASSWORD]`, `[NAZWA-SESJI]` – jeśli nie używasz `SESSION_SECRET`, pomiń linię z `x-session-secret`.)

### Przykład: adres SSE dla klienta MCP

- Serwer lokalny: `http://localhost:[PORT]/sse?userId=[NAZWA-SESJI]`
- Serwer na hoście: `https://[DOMENA]/sse?userId=[NAZWA-SESJI]`

Np. dla sesji `janek` na `https://librus.twoja-domena.pl`:

```
https://librus.twoja-domena.pl/sse?userId=janek
```

## Konfiguracja Claude Desktop (MCP po SSE)

W pliku konfiguracyjnym MCP (np. w ustawieniach Claude Desktop) dodaj serwer z **typem SSE** i **URL** zawierającym `userId`:

```json
{
  "mcpServers": {
    "librus-[NAZWA-SESJI]": {
      "url": "https://[URL-SERWERA]/sse?userId=[NAZWA-SESJI]",
      "type": "sse"
    }
  }
}
```

Przykład dla dwóch użytkowników (Janek i Kasia):

```json
{
  "mcpServers": {
    "librus-janek": {
      "url": "https://librus.twoja-domena.pl/sse?userId=janek",
      "type": "sse"
    },
    "librus-kasia": {
      "url": "https://librus.twoja-domena.pl/sse?userId=kasia",
      "type": "sse"
    }
  }
}
```

Przed pierwszym połączeniem Claude Desktop upewnij się, że dla każdego `[NAZWA-SESJI]` (janek, kasia) wykonano **POST /api/login** z odpowiednim `username`, `password` i `userId=[NAZWA-SESJI]`.

## Endpointy serwera

| Metoda | Endpoint | Opis |
|--------|----------|------|
| POST | `/api/login` | Logowanie – body: `username`, `password`, `userId` ([NAZWA-SESJI]) |
| POST | `/api/logout` | Wylogowanie – body: `userId` ([NAZWA-SESJI]) |
| GET | `/sse?userId=[NAZWA-SESJI]` | Połączenie MCP (SSE) – wymaga wcześniejszego logowania dla tego `userId` |
| POST | `/message` | Używane wewnętrznie przez transport MCP (sessionId w query) |
| GET | `/health` | Health check (status, uptime, aktywne sesje) |

## Dostępne narzędzia (Tools)

Dla zalogowanej sesji (`userId`) wszystkie narzędzia korzystają z powiązanego klienta Librus.

### Informacje o koncie
- **get_account_info** – informacje o koncie

### Oceny
- **get_grades** – wszystkie oceny
- **get_grade** – szczegóły oceny (argument: `grade_id`)

### Nieobecności
- **get_absences** – wszystkie nieobecności
- **get_absence** – szczegóły nieobecności (argument: `absence_id`)

### Plan i kalendarz
- **get_timetable** – plan lekcji
- **get_calendar** – kalendarz szkolny

### Wiadomości
- **get_messages** – wiadomości z folderu (argument: `folder_id`: 1=Odebrane, 5=Wysłane, 6=Archiwum)
- **get_message** – szczegóły wiadomości (argument: `message_id`)
- **send_message** – wysyłanie (argumenty: `recipient_id`, `title`, `body`)
- **list_receivers** – lista odbiorców

### Prace domowe i przedmioty
- **list_subjects** – lista przedmiotów
- **get_homework** – prace domowe (opcjonalnie filtr po przedmiocie)
- **get_homework_details** – szczegóły pracy (argument: `homework_id`)

### Pozostałe
- **get_lucky_number** – szczęśliwy numer na dziś
- **get_notifications** – powiadomienia

## Przykłady wywołań narzędzi

Po połączeniu klienta MCP z daną sesją ([NAZWA-SESJI]) wywołania wyglądają np. tak:

### Pobierz oceny

```json
{
  "name": "get_grades",
  "arguments": {}
}
```

### Pobierz plan lekcji

```json
{
  "name": "get_timetable",
  "arguments": {}
}
```

### Pobierz wiadomości z Odebranych

```json
{
  "name": "get_messages",
  "arguments": {
    "folder_id": 1
  }
}
```

### Wyślij wiadomość

```json
{
  "name": "send_message",
  "arguments": {
    "recipient_id": [ID_ODBIORCY],
    "title": "Tytuł",
    "body": "Treść wiadomości"
  }
}
```

## ID folderów wiadomości (get_messages) - **To potrafi się zmienić**

| folder_id | Znaczenie |
|-----------|-----------|
| 5 | Odebrane (Inbox) |
| 6 | Wysłane |
| 7 | Archiwum |

## Obsługa błędów

Odpowiedzi błędów mają postać:

```json
{
  "success": false,
  "error": "Opis błędu"
}
```

Typowe sytuacje:
- **User "[NAZWA-SESJI]" not logged in** – najpierw wywołaj **POST /api/login** z tym samym `userId` (NAZWA-SESJI), potem łącz się pod `/sse?userId=[NAZWA-SESJI]`.
- Błędy sieciowe – sprawdź połączenie i dostępność serwera.
- Błędy autoryzacji Librus – sprawdź [LOGIN] i [HASLO].

## Zabezpieczenia

- Nie przechowuj haseł w kodzie; używaj zmiennych środowiskowych i `.env`.
- Nie udostępniaj pliku `.env` (szczególnie `SESSION_SECRET`).
- Opcjonalnie ustaw `SESSION_SECRET` w `.env` i wysyłaj go w nagłówku `x-session-secret` przy `/api/login` i `/api/logout`, aby ograniczyć kto może logować/wylogowywać użytkowników.
- Serwer nie zapisuje haseł – są przekazywane do Librus przy logowaniu.

## Troubleshooting

### "Module not found: @modelcontextprotocol/sdk"

```bash
npm install
```

### "User ... not logged in. POST /api/login first."

Dla danego `[NAZWA-SESJI]` wykonaj najpierw **POST /api/login** z `username`, `password`, `userId=[NAZWA-SESJI]`. Dopiero potem łącz klienta MCP pod `/sse?userId=[NAZWA-SESJI]`.

### Problemy z logowaniem do Librus

1. Sprawdź [LOGIN] i [HASLO].
2. Sprawdź, czy konto Librus jest aktywne.
3. Sprawdź połączenie z internetem.

### Serwer nie startuje

```bash
npm install
npm start
```

## Rozwijanie

Aby dodać nowe narzędzie:

1. Dodaj definicję w tablicy `TOOLS` w `server.js`.
2. Dodaj obsługę w `handleToolCall`.
3. Używaj metod z `librusClient` (biblioteka `librus-api`).

## Licencja

MIT

## Zasoby

- [Librus API GitHub](https://github.com/Mati365/librus-api)
- [MCP Specification](https://modelcontextprotocol.io/)
- [Model Context Protocol SDK](https://github.com/modelcontextprotocol/node-sdk)
