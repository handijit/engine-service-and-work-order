# Changelog

All notable changes to this package are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the package follows
[Semantic Versioning](https://semver.org/spec/v2.0.0.html). The `service_` schema is frozen since
1.0.0: every later change is a new migration step (ORTAK §8).

## [18.0.1] - 2027-01-01

### Fixed

- Kasa ve banka keeps "Hesapta kalan" in sight at 1280 pixels whatever its rows say: a long name of a customer or a
  supplier takes a second line.
- A customer's summary names its last movements "Son hareketler" and heads what is owed after each "Bakiye", as Hesap does.
- The reports that always ask for a period (R01, R05, R24, R40) offer "Geçen ay" and "Geçen yıl" too, as the others do.
- "Teslim al" on the supplier orders stands at the end of its row, as the buttons of every other list do.

## [18.0.0] - 2026-12-31

### Changed

- **Breaking:** services are gone. The menu id and the route `services` are removed; whatever is done is labour. The works a
  shop does often are "Hazır işler", the first card of İş emirleri › İş türleri (`{ view: "work-orders", tab: "types" }`).
- **Breaking:** a work order's page has its parts and its labour alone. The customer, the vehicle, the kilometres, the kind,
  the complaint, the finding, the note, the program's own fields and the fault code are one read-only row in the page's head, changed in one
  window by "Düzenle" (`workorder.change` takes `fields` and `faultCode`: all of it is written or none). "İptal et" stands in
  Diğer işlemler. The money stands in one card, Tutar, beside the work; the bar at the foot is gone.
- A job's labour is one name and one amount. A ready work, a model's price or a montaj paketi is picked where the labour's
  name is typed: its price joins the amount, its parts the parts;
  one that is on the job already is shown, not added again. The rows of older files stay as they were written; a job
  owes what it owed, and no prim, VAT or past report changes.
- **Breaking:** `workorder.labour.save` takes `total`, the whole labour of the job in kuruş.
- What a montaj paketi's part goes over by is a part ("Kombi borusu (paket aşımı)"), no longer in the prim's base.
- The work order, the delivery slip and the service report say the labour in one row with its names; the invoice and the
  proforma keep a line for each. A slip given before prints as it was given.
- R33 is "Ürün ve işçilik bazında ciro".
- `@handijitcom/app-kit` 8.39.2 and `@handijitcom/ui` 4.36.1: a date that is being typed is not written over by the day offered, the open tabs have edges of their own, a wide table cuts no column at its edge, and a text field of two rows
  is two rows high until more is written.
- The discount's box on a job stands at the right edge, in line with the amounts; what a percent comes to is before it.
- A job handed over is wholly locked: its kilometres, complaint, finding, note, the program's own fields, fault code and
  measurements too (`jobLocked`). No photo or paper is added to it, changed or taken out. It is corrected in one way,
  "Yeniden aç", now in sight over the job.
- A past day's job entered with the day it was handed over (`intake.finish`, `request.create` with `deliveredOn`) is opened
  to be written, says that day over it, and is closed on it by Teslim et; it no longer comes delivered and open at once.
  Corrected on a later day than it was closed on, the difference is told that day, as before.
- What a job uses is said in the program's own word everywhere (`terms.part`): the screens, windows and messages, the
  statuses ("Ürün bekliyor"), the reports, the papers, the help, the import and the refusals. The names made of it
  ("Parça bekleyenler", "Azalan parça", "Parça ve stok") follow the one word.
- **Breaking:** a sector that gives `part` also gives `part.gen`, `part.dat`, `part.loc`, `part.abl` and
  `part.plural.acc`; the start stops and names the missing ones. The labels of `PRODUCT_KIND_OPTIONS`,
  `LINE_KIND_OPTIONS`, `WORK_ORDER_STATUS_OPTIONS` and `TRIGGER_EVENT_OPTIONS` may be a term (`{ term }`).
- A record's summary says each fact once, in app-kit's tight `Facts`, and leaves out what is not written: the customer,
  the vehicle or device, the part, the tyre set and the call. A device's own fields too are told only where written. A customer's shows the last jobs and movements too, and a
  closed account is said in the header alone.
- The intake asks whose it is and what came in the first row (make beside model), and the job's fields in the next.
- Lists keep a customer's name on one line; an empty "İskonto" or "Ödenen" takes no room, and nothing paid is "–".
- A list says the phone under the customer's name, the job's type under what was done and its number under its day (at
  the customers', the technician), so the jobs stand whole at 1440 pixels. The phone is typed in its place in the
  customers' list, the calls and the reminders. "İskonto" is a column once a job of the list has one; the first is given
  from the row's ⋯.
- The open jobs of a program that goes to its customers come by their day, the nearest first (`workorder.view.list`
  `byDay`), in İş emirleri and in Bugün.
- A device without its number is opened by its name; "Seri no yok" stands under it and is no link (`NO_OBJECT_CODE`). The calendar, the
  appointments, the search, the till and the prim name it so too.
- A call's waiting time is told as it is now, in the list too.
- A customer's own jobs say more of what was done: the names' column is not there, its room is.
- A device program's sample may give its devices their own numbers (`serialOf`), so its payments name a phone by its IMEI.
  A device's "Destek süresi" is told only once there is one.
- A date left half typed changes nothing by itself: a new contract keeps its end, Saha dönüşü its day.
- Gün sonu says the staff's money and the expenses once, in "Masraflar"; the line "Personel ve giderler" is gone.
- The list of reports says each in a few words (`SectorReport.summary`, else the description's first ones), the rest on
  the report's page. "Ürün ve işçilik bazında ciro" is "İşçilik ve parça cirosu", the tyre sets' report "Lastik takımları ve raflar", the long stock report "Stok düzeltmeleri
  ve eksi stok".
- A list's days say which day they are ("Geliş tarihi: Tümü"). Bugün has no tip over its boxes. A montaj paketi's parts
  stand on as many lines as they need.
- A phone is typed in its cell as it is read ("0532 …"). The name in Çağrılar, Bakımı gelenler and Hatırlatmalar opens
  its record.
- A product file exported under the older headers and kind ("Parça") still reads back.

### Added

- `jobLabour`: a job's labour as it is shown, one amount and its names.
- `programTerms` (every word of a program) and `atHead` (a word at the head of a sentence).

### Fixed

- The head of a vehicle's or a device's page keeps its total and "TL" on one line.
- Gün sonu says the expenses as a share of what went out ("Bunun masrafı"), not as money taken a second time; the question
  before a till falls below nothing calls it by its name (domain-treasury 3.21.2).

## [17.0.2] - 2026-12-31

### Fixed

- Cihazlar of the programs that go to the customer's, and Montaj paketleri, show their money whole at 1280 pixels: the
  device's type and its owner's phone stand after it, a package's price before its parts. The day's return keeps its
  "Ölçüm" and "Parça" in sight beside a long name, and the history of a vehicle or a device its job's number.
- The help says the day's return as it is now (a job left empty stays open), names the parts page and the button that ends
  a job as the program does, and tells what a rack's cell shows.
- A device's card is edited in the program's own words ("Seri no", "IMEI"), no longer "Kimlik no".
- "KDV dahil / KDV hariç" is read whole on a job with the program's own fields beside it.
- A job measured on the day's return stays open until what was done is written; its row, and the save, now say so.
- A device's page says how long its last repair is still free above its history.
- Search in Tahsilatlar and the messages about a job call it as the program does ("Onarım", "Servis fişi").
- A device without measurements names the job's tab they are written in; a job's fault code stands beside its button.

## [17.0.1] - 2026-12-31

### Fixed

- Gün sonu stands in a tab of its own: the menu's "Kasa ve faturalar" leads to the list again, and a count typed in part
  stays where it was. Given up or closed, it goes and the list tab it was opened from comes back, the closed day's report
  over it.
- A job handed over names who did it by the way to their page. What the suppliers are owed stands under their list, and the
  job's bar and its labour keep the room of every card.
- Kasa ve banka says the card payments still on their way in plain words; a part without a shelf is sent to Düzenle.
- The help says the set's hand-back, its storage fee and the month's prim as they are now.
- The guided tours point at the open tab's own (`tourTargets` is app-kit's): one behind it with the same words was taken.
- `@handijitcom/app-kit` 8.37: the bar's figure whose list is on the screen is marked.

## [17.0.0] - 2026-12-30

### Added

- A work order is one screen: its customer, vehicle (device), kilometres, type, complaint and finding are corrected where
  they stand (`workorder.change`), over its parts, services and labour; Toplam, Alınan and Kalan (or "Geri verilecek")
  stay in sight in a bar at the bottom (`workorder.money`). Moved to another customer, the job takes its own payments along.
- "KDV dahil / KDV hariç" is chosen on the job itself; its screens, its papers and its invoice say the same prices.
- İptal et works in every state, a job handed over too; its reason may be left out. When money was taken it asks whether it
  was given back (out of where it was taken into, today) or stays on the customer's account. "İptali geri al" brings the job
  back on its own days, with its parts and its debt; its invoice stays cancelled.
- "Para geri ver" gives an overpayment back (`workorder.refund`).
- Teslim et asks what was taken (all, a part, nothing), whether the rest is let off or written as debt, and what becomes of
  more money than the job comes to. A debt may be left without a payment day; it is never late.
- An invoice that no longer says what a reopened job comes to is told on the job, and renewed with one press
  (`workorder.invoice.renew`).
- "Hizmet ekle" opens a row as "Parça ekle" does: a service of the list, or one of no list as it is written
  (`workorder.line.add` takes `kind: "service"`).
- "Alınan" on the job opens its payments, each with "Tahsilatı iptal et". What was given back of a cancelled payment is
  taken back with it.
- "Araç geçmişi" on the job: each earlier visit's day, kilometres, work and owner then (`workorder.history`).
- "Gelen parçayı yaz" on Siparişler writes goods that came without an order (`parts.receiveUnordered`): the stock goes up and
  the supplier's debt is written at once.
- A job's payments say how much of one closed another debt of the customer. A payment taken on a job closes that job first
  from now on; what an earlier version matched stays as it was (`service_earlier_match`, a migration step).
- Half a plate or serial number where a new vehicle or device would be opened is asked about (`accept: ["part_of_code"]` in
  `intake.finish`, `safekeeping.item.receive` and `safekeeping.item.assign`): the one on record is named. A plate without a
  digit is asked about too; a device may have no number.
- "İptali geri al" says which invoice stays cancelled, and `billing.invoiceTotals` counts the cancelled ones (`cancelled`).

### Changed

- The month's prim, "Usta performansı" and "Kapora ve kalan tahsilat" wait less in a big file: a line is priced once for a
  report instead of twice, and four indexes hold what they read of a line, a job and an invoice: a migration step that
  changes no record.
- `workorder.deliver` takes no `vatIncluded`: it is the job's own (`workorder.change`).
- Printed papers no longer carry the customer's older debt; the account statement does.
- `billing.unpaid` replaces `billing.invoice.unpaid`: "Ödenmemiş" lists the finished jobs that owe, by their invoice, else by
  the job itself.
- A payment over what is left is asked about first (`accept: ["over_debt"]` in `billing.payment.collect`), and so are
  kilometres that clash with another visit's at the intake (`accept: ["meter"]` in `intake.finish`).
- A job's papers print the kilometres read on that job alone, else "–".
- Bugün's tile of the debtors is "Borçlu müşteriler": it counts customers. The till's movements are named "Tahsilat
  iptali", "Para iadesi" and "Para iadesi geri alındı", in Gün sonu kasa özeti too; Tahsilatlar says how much of a payment
  was given back.
- "Stoktan düş" is a column only while the job has a part that keeps stock.
- A job is not handed over with a row that has no price; one that is free is priced 0.
- A question about a slip of the hand ("Kalan 4.000,00 TL, siz 40.000,00 TL yazdınız.") has the button that corrects it as
  its main one, in focus; pressed, it goes back to the field with its value selected.
- "İş türü" of a new job is always the sector's plain one (`workorder.type.usual`): what the last jobs were no longer
  counts, so an insured or a warranty job is always somebody's choice. The setting `workorder.neverUsualTypes` is gone.
- A delivery slip without a part carries no empty table of parts.
- An invoice and a proforma say the VAT only under their total (`@handijitcom/domain-commercial-document` 2.29).
- `@handijitcom/domain-commercial-document` 2.32 is the least it runs with: a file that version opened is not opened by an
  older one. Papers and amounts of what was issued before stay as they were.
- The size budgets follow the package: `sqlite` and `react` grew by about a fifth with the one-screen job, its money and
  discount, the suppliers, the debts by hand and the season change; nothing of another package is bundled in.

### Removed

- `workorder.coverage.save` and `parts.wait.update`, which no screen asked for: the coverage and the wait are changed through
  their records.

### Fixed

- On a window of 1280 pixels no amount stands outside the screen: in Müşteriler, Araçlar, Faturalar, a job's invoices, Kasa
  ve banka and the month's prim the amounts come before the days, the kilometres and the long words.
- A list's search is empty on another tab of its page, after "Süzgeci temizle" and behind a figure of the bar (Müşteriler,
  Sözleşmeler and Teklifler among them, Parçalar, the kept sets).
- An empty row left open under Parçalar or Hizmetler is gone once the job is handed over.
- "Yarım kalan satırı tamamlayın ya da silin." goes away once the row is saved or removed; it stayed over the next window.
- "Alınan" in the job's bar stands in the line of the amounts beside it, at their size.
- A plate, a number and a phone in a table of a paper are never cut in two.
- A link in "Birleştir", "Sipariş ver" and "Mal kabul" closes the window before it opens the other screen; with something
  typed the part's name is plain text, so that nothing typed is lost by it.
- "Süzgeci temizle" on Kasa ve banka lifts the till's or the bank's own filter too.
- Teslim et says beside an old invoice with an e-document that the e-document is cancelled where it was issued; the
  sentence was never drawn.
- The row typed last was missing from the total of Teslim et.
- Another customer chosen at an intake started from a customer's page went back to the first one when its tab was left and
  looked at again.
- An unpaid invoice an earlier version left on a cancelled job was shown as "Ödendi".
- Tab after a new plate went past its owner's name to the kilometres.
- A minus in İndirim or İşçilik took the saved amount off; the field now says it cannot be read and keeps it.
- "-100" typed in an empty İndirim or İşçilik was refused without a word: "İndirim eksi olamaz."
- A part line, a package's part and its excess take the unit of the part's card: pipe sold by the metre was "adet" on the
  invoice.
- "Araç geçmişi" told the complaint of a job as its work.
- Several windows opened one after another once a job was handed over.

## [16.0.4] - 2026-12-28

### Fixed

- An update that could not bring the records to the new version said the file stood as it was, which an update cut
  short between two versions does not keep. It now says what always holds: the records were not deleted.

## [16.0.3] - 2026-12-28

### Added

- "KDV istisna kodu", from `@handijitcom/domain-commercial-document` 2.28: Teslim et (with its invoice) and Fatura kes ask
  it once, only when a line at 0 % does not say why; a part, a service or a model price at 0 % may keep it on its card.
  None is suggested. `workorder.deliver`, `billing.invoice.issueWorkOrder` and `billing.invoice.issue` take `exemption`;
  `billing.invoice.untaxed` says which lines need it.

### Fixed

- An invoice with a line at 0 % was refused and nothing on the screen could give the code it lacked, so a job handed over
  with its invoice stayed open.
- A quote or an order not given yet, an open call and a vehicle's owner kept what the customer's card said before it was
  changed, or before two cards were made one: the name, the phone, the e-mail, the tax number and office, a call's address.
  They follow the card, and go back with their search text when a merge is taken back; a file of an earlier version is put
  right as it opens, where its journal proves it. What was given, closed or written otherwise stays.
- The copy taken before an update is read back before any package changes the file, not only before the engine does: a
  package's own step that writes a record made every copy look short, and the file was refused.
- Bakımı gelenler: a long make and model goes on to the next line under its plate, which stays on one line; it pushed the
  row's ⋯ out of the table in a window 1280 wide.
- Ayın primini hesapla, Personel and the help named the person who does the work "usta" in every program; they take the
  program's own word, "teknisyen" for one. The prim's row in a person's account is named "Prim". A guard reads every text.

## [16.0.2] - 2026-12-28

### Fixed

- A phone, a day with its hour or its state and an amount stay on one line in every table. A guard reads every table's
  columns.
- In a window 1280 wide the last button of a row stood outside the table in Bakımı gelenler. There, in Hatırlatmalar,
  Sezon daveti and Teslim alınmayanlar the phone is under the customer's name, still typed in its place (the printed list
  keeps its own column), and a row shows two buttons, the others in its ⋯: "Mesaj yaz", "Ertele", "Davet metni" or
  "Listeden kaldır". The column "Mesaj" of the first two is gone.
- A renamed customer is named so in the jobs, the vehicles, the reminders and the reports, which said the old name; a file
  of an earlier version is put right as it opens. Issued invoices and papers already given keep the name they were given
  with.
- The sample data loaded early in the morning wrote its calls of 08:00 and later into the future, so a call taken right
  after it stood before them: an hour of today still to come is the moment of the load.

## [16.0.1] - 2026-12-28

### Added

- A program without the reminders' module lists the works an earlier version deferred too: Müşteriler has the tab
  "Hatırlatmalar" while one is waiting (each with its day; "Aradım", "Randevu ver", "Listeden kaldır") and none after the
  last, and Bugün's waiting jobs say from their day on how many have come and open it (`workorder.deferred.list`,
  `.answer`). A booked one is asked about again on its appointment's day; one called or booked leaves with its object's
  next job. Nothing is deferred anew, and a program with reminders is as it was.

## [16.0.0] - 2026-12-27

A picked service is a row of its own, the day end is one screen, and a file of any published version opens in this one.

### Added

- "Hizmetler": the services of a job in a table under Parçalar (name, quantity, price, amount), on the page, on the work
  order, the delivery slip, the proforma and the invoice. Parçalar, Hizmetler and İşçilik have subtotals on all of them.
- The records of every published version (1.x to 15.x) are brought to today's tables. The copy taken before is read back
  first (`backupNotWhole`); every step is in one transaction, a failure leaves the file as it was (`migrationFailed`).
  Old labour lines are rows of Hizmetler with their own name, quantity, price and staff member. Balances, tills, stock,
  months, prims, documents and debts are the same to the kuruş.
- A file left beside the open one (`.eski-surum-`) comes back by itself while nobody has written in the open one; else
  Bugün and Ayarlar > Yedekleme say what each has and the user chooses, both ways (`core.earlierFile.open`).
- "Belgeler" stays open until the paper is there; a proforma that could not be drawn is drawn again, not made twice.
- "İş notu" on the job's Bilgiler, only while there is one: what an earlier version kept that has no place now. It is on
  no paper of the customer's.
- A prim rule may be kept to services again ("Hizmetler"). An earlier version's hourly and stage share rules pay that
  version's jobs alone.
- A work an earlier version deferred is reminded from its day on, in Bakımı gelenler (`maintenance.due`: `recall`, `work`,
  `plan` null) and in Hatırlatmalar: called, booked, and gone with the vehicle's job or "Listeden kaldır". Nothing is
  deferred anew.
- `createTestWorld({ file })`: a world over a copy of a file.

### Changed

- **Breaking:** `workorder.line.addService` adds a line of kind `service` and answers its id as `line`; it no longer adds
  to the labour. `workorder.line.list` tells `isCustomerPaid`. `core.earlierFile` answers the file and what both files
  have, not a path. A package's excess is a line of its own.
- **Breaking:** "Gün sonu" is one screen (`CashCloseScreen` in place of `CashCloseWizard`).
- A part card's price has its VAT in it, as a service's has: a 1.x file's prices are raised by each card's own rate as it
  is opened, once (1.000 is 1.200). Its old jobs and quotes keep their amounts and take a card at its price without the
  VAT. `workorder.line.list` tells `isPricedNet`.
- A percent prim is taken of the services and the labour without their VAT, each row by its own rate after its discount,
  as the proforma's row says it; "Usta performansı" adds up the same. An approved month stays as it was.
- A button that does its work by the press alone says it is at work until the answer and takes no second press
  (app-kit 8.25.2, ui 4.26.1): the next steps, the menus, the statement's Yazdır and Excel, a row that opens a paper, and
  the row buttons "Aradım", "Randevu ver", "Geri al",
  "Konuşuldu", "Kapsamdan çıkar", "Bildirildi olarak işaretle".
- Peers: `@handijitcom/ui` 4.26.1, `app-kit` 8.27.1, `domain-commission` 1.6.2, `domain-commercial-document` 2.27.0,
  `domain-employee` 1.8.1, `domain-party` 1.25.1, `domain-treasury` 3.18.3, `report` 1.8.3, `engine-kit` 2.28.1,
  `data` 2.20.0, `electron` 2.8.1.

### Fixed

- A paper is printed once what is typed on the page is saved: a labour amount left by the press on the button was missing
  from the work order and the proforma.
- The month's prim is shown without being written and undone, its jobs named in one question, and a list reads a
  vehicle's plate alone, not its whole card: a month of 3,900 jobs opens in under 300 ms.
- The invoices open at once however many there are: what is unpaid of each read the lines of every invoice. "Ödenmemiş"
  starts from the open debts, the quotes are paged and counted in SQL (more than 5,000 were not all shown), and "Kapora ve
  kalan tahsilat" adds the deposits and the invoices up once.
- Bakımı gelenler reads the plans that are due alone, not every vehicle's: with 1,500 vehicles it opened in over a second.
- "Kârlılık" of an earlier version's jobs: their cost is told once as the file opens, not at every reading.
- The invoice and purchase order lists follow the column they are asked to be ordered by.
- Nothing is saved with what was read for the choice before it. A call saved by Enter after its phone is changed is the
  new caller's, whose name, address and object replace the last one's unless typed by hand; a prim, salary or advance
  paid, a quote's line, a job's fault code, a contract's objects, a month's charges and an invoice's recipients follow
  what is chosen now. A form waits for what it reads and says it when it could not be read, with "Yeniden dene".
- "Kabul edildi" offers the customer's own devices: its list was refused at every opening and stood empty, so the job of
  an accepted quote opened without its device. A guard holds every channel, name, filter and limit the screens send
  against the real ones.
- A contract covers only its own customer's objects (`contractObjectOwner`), also when its customer is changed.
- A contract whose vehicle or device an earlier version had deleted opens again and names it; its page was refused.
- "Geri al" of an import leaves the customers, vehicles, devices and parts used meanwhile and says why (`recordInUse`): it
  deleted them, and the list and page of quotes, a purchase order and a contract naming one were refused. Files where that
  happened open them again, by the name they had; the call list leaves a deleted customer out.
- "Geri al" of an import takes back a customer whose only movement is the "Önceki borcu" the import wrote; it was left as
  one with movements.
- A customer or supplier with movements on the account is refused in the engine's own words, which name "Müşteriyi sil";
  domain-party's sent to a passive card, which no screen has.
- What only a deleted job, quote, order or invoice draft named no longer holds a customer, part or staff card.
- What came with a goods receipt taken back is not counted as received, and an order taken back is not on its way.
- A job of two staff members moved on the calendar keeps the other one; moved in the month, which has no columns, it
  keeps both.
- Ayarlar: a section that could not be read is not drawn empty over what is stored, and a value changed elsewhere since is
  not written over. Saha dönüşü keeps what was typed for the jobs that were refused.

### Removed

- `SERVICE_SCHEMA_SQL` of the `/sqlite` entry: the published steps are the chain's own; `SERVICE_TABLES`
  says what the engine keeps.
- An earlier version's file is no longer set aside for an empty one.

## [15.1.6] - 2026-12-26

A day already told never changes: what is taken back later is written on the day it is taken back. A guard over every
registered report (`readPastReports` of `/testing`, for the programs' own reports too) holds it.

### Added

- Stok düzeltmesi: the quantity counted on the shelf is typed in the "Stok" cell of the parts list or in the "Elde" cell
  of the part's page. The difference is a movement of today at the cost held (`parts.stock.count`); it touches no till,
  account or purchase and sets a part below zero right. "Geri al" is in the message and on the part's movement
  (`parts.stock.takeBack`), written on the day it is done, with an optional note beside it (`parts.stock.note`). A part
  used meanwhile is not written over. "Stok düzeltmesi, eksi stok ve eksik parçayla iş emirleri" lists them; it named
  count differences no screen could write.

### Fixed

- "Hizmet ve ürün bazında ciro": an invoice cancelled on a later day stays on its own day and goes out on the day it is
  cancelled; it vanished from its day. A proforma is no longer counted, here and in "Kapora ve kalan tahsilat".
- A job opened again stays on the day it ended and goes out on the day it is opened, then comes in on the day it ends
  again: "Günlük iş özeti", "İş emri kârlılığı", "Ödeme şekline göre iş dağılımı", the usta's performance and workload,
  "Dönem servis dökümü" and the prim. A prim already approved is taken back in the month of the reopening.
- "Günlük iş özeti": a job cancelled later, a dropped contract's too, stays in "Kabul" on the day it came and stops
  waiting on the day it is cancelled.
- The usta's workload keeps what a past day's plan held when the job or the appointment is moved later, and the daily
  capacity of the days before it was changed.
- "Parça bekleyenler", "Ziyaret uyumu": a part given up and a visit cancelled after its day stay, as "İptal".
- "Tekrarlayan arızalar" counts the days from the earlier job's end before the repeat, not from a later one.
- A past job changed on a later day than it was entered on writes the difference on that day, in the account too.

### Changed

- An employee with a salary, a payment, a prim or a job, a person's place in the plan with work in it, and a job of an
  earlier day are not deleted; the refusal says why and names the way ("Ayrıldı", "İptal et").
- "Ayın primini hesapla" is one screen: the month (the last one chosen), each person's prim, the total and the approval
  beside the sentence that says it locks the month. Looking at a month writes nothing (`commission.month`);
  `commission.period.approve` takes the month with what the screen showed, opens, computes and approves it in one write,
  and refuses it when the prim has changed meanwhile. The statement is printed once the month is approved.
- "Ölçüm" opens at once on a device with several forms: the form is chosen on top of the window, and what is typed in
  one form stays while another is open.
- The help on storage names the one-screen intake.
- "Yaklaşan periyodik işler" and "Sözleşme yenileme takvimi" have no "Gün": they tell how things stand today.
- The account's statement on the screen begins with what was owed before its range. Asks for `app-kit` 8.25.
- The schema's step 4: the ends of the jobs day by day (`service_job_finish`, `service_job_finish_line`), the past
  plan's minutes (`service_planned_load`) and capacities (`service_resource_capacity`), a stock correction's note (`service_stock_correction_note`). `finishLinesSql` of `/sqlite`
  gives a program's own report the lines of those ends.

## [15.1.5] - 2026-12-26

### Fixed

- A measurement in per cent reads "%9,4", its band "%8,5 – %10,5": on the job, on the device, in Ölçüm formları and on
  the printed form. The sign stood after the number.
- Marka hakedişi asks for a brand only once the month has one; the empty "Marka yok" box opened nothing.
- "Günlük iş özeti" reads the jobs and the deliveries once for all its days; it read both whole for every day. A test
  holds every report to reading no growing table from end to end as it opens.
- The screens take the day and the hour from the company's time zone, as the data does: on a computer set to another one
  Bugün counted the wrong day's appointments and sets past midnight, and an appointment's hour was shown shifted.
- Ctrl+K finds a work order's number ("IE000012", "ie 12") by its index; it read every work order of the file. The number
  alone finds it, too ("12").

### Changed

- Ctrl+N presses the open screen's button for a new record also where its name does not begin with "Yeni": the intake
  ("Araç kabul", "Lastik kabul"), "Paket teslim al", "Sipariş ver", "Paket ekle", "Model fiyatı ekle", "Ödeme yap".
- An installation job that ends opens its "Kurulum tutanağı" after the receipt, ready to print.
- "Tekrarlayan arızalar" has no "Geri dönüş onaylı" column: a repeat is linked as it is received, with nothing to
  approve.
- Asks for `domain-dynamic-form` 1.9, whose words write a number with its unit, `domain-party` 1.23.4 and
  `domain-treasury` 3.16.1, whose reports over the till read faster.

## [15.1.4] - 2026-12-25

### Changed

- A movement of a person's account removed on a later day stays on its own, and a row of today takes it back ("Avans /
  ara ödeme iptali"), as its money does: a past month's account, statement and "Personel maliyeti" do not change.
  "Sil" says so, and neither row has it again. Asks for `domain-employee` 1.8 (its schema step 5).

### Fixed

- A customer's payment taken back is "Tahsilat iptali" in Kasa ve banka too; it read "Ters kayıt".

## [15.1.3] - 2026-12-25

### Changed

- A customer's payment taken back is "Tahsilat iptali" everywhere: the statement, "Gün sonu kasa özeti", Kasa ve banka
  and the button "Tahsilatı iptal et". "Ödeme iptali" is for what the business pays.
- Asks for `domain-party` 1.23.2, whose words these are.

### Fixed

- A printout's account line: a payment that closed a later job's debt is not in "Ödenen" of an older document printed
  for the first time after it; that job's slip says it.

## [15.1.2] - 2026-12-25

### Changed

- A job's debt changed or taken off on a later day is written on that day: the days before keep what was owed, on the
  customer's statement and in the balance of a past day. The debt keeps its age, its due date and its payment day; what
  changes on the day it was written is one row still.
- A payment cancelled on a later day stays on the day it was taken and goes out on the day it was cancelled, in "Günlük
  iş özeti", "Gün sonu kasa özeti" ("Ödeme iptali") and "Bugünkü tahsilat"; one cancelled the same day is on neither
  side. domain-treasury 3.16's one rule. The customer's statement shows both on their days, the second as "Ödeme iptali"
  with the receipt's number.
- "Açık işler", "Parça bekleyenler", the kept sets' report and "Sözleşme tahakkuk ve tahsilatı" have no day to choose:
  they say how things stand today.

- Asks for `app-kit` 8.22, `domain-party` 1.23.1 (its schema step 8), `domain-treasury` 3.16, `domain-stock` 2.8.1,
  `domain-safekeeping` 1.2.2 and `domain-product` 4.0.1: an import of parts finds the ones already there by an index.

### Fixed

- A printout's account line: a payment cancelled on a later day is not in "Ödenen", and another job's debt lowered on a
  later day is no payment. A slip already given stays as it was printed.
- A measurement filled between 00:00 and 03:00 is shown on its own day, and the repeat warning ("Kaçak şüphesi")
  counts its days from it: both took the UTC day (`filledOn`).
- The plate in a set's row of Bugün ("Bugün çıkacak") opens the vehicle, as it does in Lastik deposu; it opened the set.

## [15.1.1] - 2026-12-25

### Fixed

- A figure of Bugün opens a list of as many rows as it counts: "Parça bekleyen" the jobs waiting for a part, "Acil
  çağrılar" the urgent new calls, "Bugünkü randevular" today's appointments. The filter stands over the list and one
  press takes it off (`request.queue` with `grade`, the appointments' `today` filter).
- `tourTargets.firstRow` opens the record of a list whose first cell is typed in its place (Parça ve stok): it opened
  that cell.
- "Parça bekliyor" and "Parça geldi" are read as what they do: the button said it was pressed too, under a name that
  changed.

## [15.1.0] - 2026-12-25

### Added

- `billing.invoice.cancel` ("Faturayı iptal et" on the invoice's page): the invoice stays in the lists as "İptal"; the
  job, its debt and its payment stay as they are and the job can be invoiced again.
- `billing.payment.cancel` ("Ödemeyi iptal et" in Tahsilatlar): the money goes back out of its till or bank and the debt
  is open again; one of a closed till day goes out today. Tahsilatlar lists the deposits and the cancelled payments too.
- "Fatura kes" asks who the invoice is made out to (`recipients`, `billing.invoice.payers`,
  `billing.invoice.issueWorkOrder`): the payer unless another customer is chosen. The debt and the payments stay with
  the payer; the job, the invoice's page and its note say who pays (`service_invoice_payer`, migration step 2).
- "Garanti bitişi" on a device's card (`warranty_ends_on`, `service_object_warranty`), in the list, the import and the
  export (`asset.object`, where the objects are not vehicles): "Garantili yap" suggests by it, else by the installation
  day as before.
- Edited in their cells: a device's name, the phones of the call lists, a call's phone and complaint, a draft quote's
  subject, validity and line descriptions, a part's code, an appointment's subject, a staff member's duty, plan place
  and state.
- Two cards of one customer: a new customer that looks like a kept one (phone, tax number, name) is said, at the intake
  while the owner is typed as well ("Bunu kullan"); "Başka bir müşteriyle birleştir" on the customer's page moves every
  record of the other card to this one in one transaction (`party.duplicates.find`, `party.duplicates.merge`).
  "Birleştirmeyi geri al" there, and "Geri al" in the merge's toast, open the card that went again with its own
  vehicles, jobs, invoices, payments and debt; refused with its reason once this customer has a new record
  (`party.duplicates.merged`, `party.duplicates.unmerge`). What the nightly reminder scan lists by itself does not
  count as one: it is taken back and listed again for both.
  A job whose two payers became one (a customer and an insurer) keeps both parts of its debt: what is owed, collected and
  put on credit is their sum, and its older invoice is paid first. Each part
  is invoiced by itself, once.

### Changed

- The intake is one screen (app-kit's `NewRecordPage`): saving opens the work order at once, its toast prints the slip and
  the label, the complaint's category and the day of an earlier job are in "Diğer bilgiler". Takım kabul asks the bin on the same screen and takes the
  set in on it in one write; with no bin free the set is kept off the shelves.
- A job's papers are one row of Diğer işlemler, "Belgeler", which opens the ones the job has.
- The VAT rate is the card's, else its group's, else Ayarlar › Firma's; a labour takes the company's. A card's own rate
  is optional, in "Diğer bilgiler". A line keeps the rate it was written with.
- "Bugünkü tahsilat" counts the deposits too. The screen that closes the day is "Gün sonu".
- "İş türü" of an intake and of a call comes chosen: the type the business opened most in the last 90 days
  (`workorder.type.usual`), the sector's `intake.workType` / `request.workType` until it has a job; a periodic
  maintenance never (`maintenance.workTypes`, `workorder.neverUsualTypes`).
- A staff member who left is no longer offered; the name stays on the records that have it.
- Needs app-kit 8.21, domain-product 4, domain-party 1.20 and domain-attachment 2; a job's files are added as files, a
  paper without one is not offered.

### Fixed

- A staff payment of a closed till day, removed, goes back into today's till; the closed day's count stays as it was.
- An IMEI typed at the intake takes the phone, the first type of `asset.imeiTypes`, not the first by name.
- A work type or a tyre set's size still missing is marked on its field, which takes the focus.
- Cancelling a job opened again after its invoice names the invoice and takes it back with the job ("Faturayı da iptal
  et", ticked; `workorder.transition` with `cancelInvoices`): the invoice stayed valid with the debt gone, unsaid.
- An invoice cut after the shares of a split job changed is refused while the other share's invoice would make them more
  than the job; "Fatura kes" is on the job's page while any share of it has none.
- A cancelled invoice counts in no report and in no comparison with the job's amount.

- A part without a price shows "–" in its price cell; the part search says the stock before the code; the labour's
  fields and "Yapılan işler" stand as far apart as the page's other blocks.

## [15.0.1] - 2026-12-24

### Fixed

- "Gün sonu kasa kapanışı" is a route of its own: the menu's "Kasa ve faturalar" leads back to the list, where a press
  did nothing before. The wizard ends on the list tab it was opened from.

## [15.0.0] - 2026-12-24

The work order made simple. A file of an earlier version is not read: it is set aside, whole, beside the new one, the
program opens clean and Bugün says where the earlier file is (`core.earlierFile`).

### Changed

- **Breaking:** a work order has two stages, under way and handed over. A workshop job is under way from its intake; a
  field job is open until it is done. İş emirleri has Onarımda, Teslim edilen and Tümü (Açık, Biten and Tümü in a program
  without an intake, with the job's day and technician).
- **Breaking:** one step ends a job, `workorder.deliver` (Teslim et; "İşi bitir" at the customer's): the parts leave the
  stock, what is paid is collected, the rest goes on credit with its day, the invoice is issued when asked, all in one
  transaction. `workorder.delivery` reads what its window shows. No label is scanned but a kept set's.
- **Breaking:** a job has one labour amount, one staff member and what was done (`workorder.labour.save`); its lines are
  parts only. A service's price joins the labour, its work what was done, its parts the table; what a package goes over
  by joins the labour too. The prim is counted from that one amount, to that one person.
- The parts are typed in the table itself: Parça ekle adds an empty row at each press, a row saves itself when it is
  left, a value is changed by pressing it, "Stoktan düş" is a column.
- **Breaking:** no line shows a VAT rate and a job has one Toplam. "KDV dahil" in Teslim et says whether the VAT is in
  the prices or comes on top, for the debt, the collection and the invoice alike. The rate is the card's; a labour's 20 %.
  A quote, a proforma and a service's or a part's price are taken as they are typed.
- "Parça bekliyor" is a mark put and taken by one button (`workorder.partsWaiting.set`); a job that waits for its parts is
  handed over only once asked.
- A warranty, a contract or a free return is of the whole job: its customer pays nothing.
- Atölye is Takvim and Randevular; Bugün shows the jobs under way, those waiting for a part and what is owed.
- What is paid at Teslim et, and a job's deposit, closes that job's own debt first and what is over the oldest one
  (`billing.payment.collect` with `ownFirst`); Tahsil et still closes the oldest first.
- Teslim et says when a job opened again no longer comes to its issued invoice, which stays as it is.
- A job handed over with the VAT on top says its amount, its VAT and its Toplam on its page and its slip
  (`workorder.line.list` returns `total`, `vatOnTop` and `due`).
- İş emri yazdır and Teslim et stand on every job, the other papers in Diğer işlemler; Tahsil et stands first only while
  the job itself is unpaid. A plate or a number in İş emirleri and Bugün opens the work order.
- The delivery slip prints "Destek (gün)" only when a line has one.
- Needs app-kit ^8.20.1, print ^1.6.0 and ui ^4.24.1.
- A part line's `product: null` makes it a written part; `workorder.line.list` names the warehouses and the
  serial-tracked parts.

### Removed

- **Breaking:** the customer's approval (the `approval` module, its operations, queue, threshold, message and document),
  the deferred work, the boards, the stage sets and the stage shares of the prim, the hourly prim, the "ready" message,
  the outside repair's cost and price, `profile.workOrderTabs`, `workOrderBoard` and `approvalThreshold`, and the
  dependency on domain-customer-approval.
- The reading of files of earlier versions.
- **Breaking:** the channels no screen calls: `asset.labels.assign`, `asset.meter.void`, `asset.object.history`,
  `asset.ownership.transfer`, `asset.plan.due`, `attachments.list`, `billing.dayEnd`, `billing.deposit.list`,
  `billing.due.set`, `billing.invoice.periodic`, `contract.overdue.list`, `forms.response.previous`,
  `forms.template.fields.get`, `forms.template.match`, `intake.compare`, `outputs.template.save`,
  `parts.countVariance.usage`, `parts.line.stockOptions`, `parts.supplierReturn.list`, `parts.toOrder.retry`,
  `party.contactPerson.replace`, `party.duplicates.find`, `party.duplicates.merge`, `party.interaction.log`,
  `party.parentAccount.summary`, `personnel.pay.remove`, `recall.conversion`, `safekeeping.position.suggest`,
  `staff.availability.save`, `warranty.brandClaim.paid`, `warranty.brandClaim.rejected`, `workorder.external.cancel`,
  `workorder.repeat.find`; and the permissions `service.party.merge` and `service.outputs.design`.

## [14.5.3] - 2026-12-24

### Fixed

- Gün planı and Atölye read the calendar whichever tab is open, and Kasa ve faturalar its Marka hakedişi: their
  tabs lost their count, or showed a false 0, while another tab was open. A count not read yet is no longer drawn as 0
  on any list's tabs.
- The day's closing record has its "Toplam" line and says each account's name once (domain-treasury 3.14.1).
- The right line of every table and box prints as thick as the left (document-theme 1.8, print 1.5, taken together).
- The customer's account statement and the quote have their name (HESAP DÖKÜMÜ, TEKLİF) at the letterhead's right, as
  every other document.
- The first start's two choices (Örnek veriyle başla, Boş başla) are one height.
- A status tab with a count of three digits or more no longer widens at the first opening (app-kit 8.18).

## [14.5.2] - 2026-12-24

### Changed

- The intake slip, the delivery slip (A4, A5, 80 mm), the service report and the kept goods' intake and release slips always
  have the empty "Teslim eden" and "Teslim alan" boxes, signed on the paper (Satış Sonrası Hizmetler Yönetmeliği
  art. 11). They are no document choice: a saved choice that left them out is not read. A slip given before is
  printed again as it was.
- The boxes stand in one block with what is signed, so they never go over to a page alone.

### Fixed

- The intake slip's phone fills its row for a customer with an address too.

## [14.5.1] - 2026-12-24

### Fixed

- The line row's price field stands level with the others at 1280 px, its label on one line; Ekle and Kaydet are secondary
  beside the header's next step, and the row has a card's padding.
- The approval's note of Bilgiler is in a card of its own, "Müşteri onayı"; the cards of Bilgiler and the intake's blocks
  stand a full step apart.
- Yardım gives the steps after the invoice in their order: Teslim et, then Tahsil et.

## [14.5.0] - 2026-12-24

### Added

- A job of a past day: `intake.finish` takes `receivedOn` and, for a job already handed over, `deliveredOn`; its
  maintenance and support periods run from the real days, its parts leave the shelf on them (today, when the shelf was
  counted since), its money goes to today's till with the job's day in the note, a closed prim period stays as it is,
  and no message or recall comes of it. `workorder.head` tells the day it was entered. `safekeeping.item.receive`
  takes `receivedOn`. New table `service_past_job`.
- A call of a past day: `request.create` takes `receivedOn` and, for a job already over, `deliveredOn` with its `type`; the
  call is then saved with its finished work order (`workOrder` of the answer), under the same rules. A call's and a kept
  set's page tell the day they were entered.
- The delivery slip prints the customer's address, the complaint and the finding, each only when there is one; both
  slips a device's kind. The service report prints the address and the totals with the VAT.
- `outputs.keep` keeps what the user printed or saved, `outputs.slips` lists the slips given of a job. After a correction
  the preview offers "Güncel bilgilerle yeni fiş kes": a slip of today; the old one stays and prints again as it was.
- The company's document choices (doc-template 1.7): `core.document.choices` and `core.document.choices.save` for Ayarlar.
  `DOCUMENT_RULES` says what each printout does with them: the delivery slip and the service report always print the phone,
  the VAT column may go from the work order, the proforma and the quote, never from the invoice.
- "Müşteriyi sil" and "… kaydını sil" on a customer's and an object's page: `records.removal.read` counts and sums what goes
  (and the contracts still running, the tills that lose money, the bin of a set that holds it), `records.removal.run`
  takes exactly that, for good, after a backup. Jobs, photos, invoices, collections and the slips kept of them go; another
  customer's, an insurer's or a fleet's invoice and a closed day's report stay and print as they did. A set still on the
  shelf holds the removal. Kasa ve banka and Kasa kapanışları say what a removed record took out of a line and of a closed
  day (`removed` of `billing.movements` and `billing.cashSession.closed`).
- Main's channel `attachments:cleanup`: the removed records' files leave the folder at once.
- Yardım tells how a customer or an object is removed, all data is wiped, the text size and the documents are chosen.
- A plate reads "34 ABC 123" while it is typed; a foreign plate is kept as it is written (it was refused).

### Changed

- The intake is one screen and a summary: the plate or code, a new object's owner, the work, the program's own fields and
  the photos together, in full rows whatever the object asks (`IntakeCells`), closed with "Kabul et". The work order opens once, also after a cut
  save. Takım kabul the same, then the bin; a set's season is chosen from a list and its hints are in the labels.
- The work order's page has two tabs, Kalemler and Bilgiler. A line is added and changed in the row under the list, without
  a dialog. The customer is a link in the head; the card beside the page is gone.
- Needs app-kit 8.16, ui 4.22.8, print 1.4.1, doc-template 1.7, document-theme 1.7.2, engine-kit 2.24, domain-party 1.15,
  domain-treasury 3.14 and domain-commercial-document 2.23. A program's guided tours point at the new screens: the card
  `work-order-customer` and the dialog of a line are gone, the intake ends with "Kabul et".
- The size budgets: react 174 kB (measured 172.8), sqlite 217 kB (215.7), index 55 kB (54.2), for the jobs of a past day,
  the line row, the slips given, the document choices and the removal; nothing the new screens replaced is left.
- A final document is kept as it was first printed (doc-template's `createOutputs`): an issued invoice, a receipt, a closed
  till, an approved prim period, the intake, delivery and custody slips. A slip printed before this version is kept from
  its next printout on. Looking at the preview keeps nothing: only a print or a saved PDF does. The printouts'
  refusals are doc-template's (`OUTPUT_UNKNOWN`, `LAYOUT_UNKNOWN`, `MERGE_MIXED`, `EXCEL_UNKNOWN`).

### Fixed

- The delivery slip lists every line of its total: an outside job and a surcharge were left out.
- A printout's total goes to the next page with the last rows of its table, never alone; a row is not cut in two.
- On an 80 mm roll a slip's boxes stand two in a row (document-theme 1.7.1): a date or a make no longer breaks.
- An object's make and model print in one box, "Marka ve model", on every document, after its reading: the kilometre
  stands beside the plate.
- The intake and the delivery slip call the job's day "Kabul tarihi"; "Fiş tarihi" is printed only when it is another day, and
  the phone fills the row it is alone in.
- A program without an intake (kombi servis) no longer offers the intake and the delivery slip on a work order.

## [14.4.1] - 2026-12-23

### Fixed

- Lastik deposu shows a stored set's states under the title "Durum" again; they leaned to the table's right edge with the
  row actions.

## [14.4.0] - 2026-12-23

### Added

- A list never ends silently: it reads 200 rows, says how many there are and reads more with "Daha fazla göster", up to
  1,000; past them it points to the search box. Work orders, deferred work, customers, objects, debtors, recalls,
  appointments, stored sets, parts, stock movements, purchase orders, invoices, collections, till movements, quotes,
  calls and shipments use it (`useRows`).
- `billing.invoice.unpaid`, the invoices with money still open whatever their age; `id` of `workorder.view.objects`;
  `search` of `billing.movements`.

### Fixed

- An object's page opens however many objects there are. It looked among the 500 visited last and stayed empty for the rest.
- Ödenmemiş lists every unpaid invoice. It chose them among the last 300 invoices.
- Kasa ve banka searches every movement, not the last 300.
- Atölye › Randevular lists the coming appointments first, the nearest on top, then the past ones from the last. It showed
  the oldest 200.
- An appointment longer than seven days is refused in days, not in minutes, at its own field, and İşi planla says how many
  hours it takes.

## [14.3.0] - 2026-12-23

### Fixed

- A till that closes short or over says so in words ("Eksik 1,00 TL", "Fazla 1,00 TL", "Fark yok") in the day end, in
  Kasa kapanışları and on the printed report; it was a negative amount.
- Money that names no till goes to the oldest active one. It went to the first by name, so a second till could take over
  the day in the middle of it.

### Changed

- Needs domain-treasury ^3.12.0. An opening count's difference is journaled by it (`treasury.opening_difference`).

## [14.2.0] - 2026-12-23

### Added

- Kasa ve banka has "Kasa kapanışları": the closed days, and each one's report printed again
  (`billing.cashSession.closed`).

## [14.1.1] - 2026-12-23

### Fixed

- "Kasa kapandı." stayed on every screen until it was closed by hand, and covered the page's main button while the help
  or a tour was open. The till's report opens in the preview by itself now, ready to print, as a delivery's slip does.
- A row with fewer buttons than the others keeps them at the table's right edge (Sezon daveti).

## [14.1.0] - 2026-12-23

### Added

- `findsText(parts, search)`: whether a row held in memory has what was typed, for a program's own list.

### Fixed

- A phone finds its record in every list, however it is typed ("0532 555 12 34", "05325551234", "+90 532…", its last
  digits): the customers, the season and maintenance invitations, the staff and the sets not collected found none. The
  engine kept an older copy of engine-kit's list search; the copy and its phone text are gone, and what is searched in
  memory is searched by one function, `findsText`, which folds Turkish letters as the lists do.
- A page opened when a save finishes no longer pulls back a user who has left it meanwhile.
- A periodic job's next day is right in its list, on its card and in "Yaklaşan periyodik işler" (R10) after an undo.

### Changed

- Needs app-kit ^8.14.0, engine-kit ^2.22.0, ui ^4.22.5 and electron ^2.6.1.

## [14.0.2] - 2026-12-23

### Fixed

- No file could be chosen for an import: the engine answered `transfer:read-sheet` and
  `transfer:export-excel` with copies of its own, and the copy refused what app-kit 8.7's page sends.
  Both are app-kit's now, for every program; `MAX_IMPORT_ROWS` and the handlers' `today` are gone
  from `/main`. A file that could not be written is said in its own words.

## [14.0.1] - 2026-12-22

### Fixed

- The first letter typed the moment a dialog opens is kept (app-kit 8.7.1, with ui ^4.22.0 and
  engine-kit ^2.15.2, whose import names what the program already has).
- A prim rule by Aşama payı could be chosen but not saved: no field asked its shares. The rule's dialog asks them, each
  stage by its name, and the rule's scope (Onarım türleri, Hizmetler, the staff member). While such a rule is active the
  work order's Diğer işlemler has "Aşamalarda çalışanlar", who worked each shared stage.
- The rules' list names every method (İş başı and Saatlik read "–").
- A vehicle or device taken in with a wrong plate, number, name or owner is corrected on its page: Düzenle. A vehicle's
  page shows and asks its model year, colour, chassis number and, in "Muayene ve sigorta", the days its inspection and
  insurances end, which the upcoming works report reads.
- A wrong owner is corrected on the day it was written: the second owner of one day was refused.
- "Örnek veriyi sil" was refused by the file ("FOREIGN KEY constraint failed") once the company had used the sample: a job
  for a sample customer, a sample part on its own job, cash taken into the sample's till day. What the company's own rows
  stand on stays now, whole (a vehicle with its owner, a document with its lines), and the balances are counted again;
  what the program itself wrote about a record that goes, goes too. Needs data ^2.15.1.

### Added

- `workorder.type.defaults` answers the sector's `stages` (key and label); `vehicle.profile:get` takes the asset object's
  id too.

## [14.0.0] - 2026-12-22

### Added

- The top bar's search on every page but a wizard's (Ctrl+K): a work order by its number, a vehicle or device by its plate or
  serial (a part of it is enough), a customer by name or phone, a part by name or code. `shell.search` answers parts
  only, no service card of the catalogue.

### Changed

- **Breaking:** `defineServiceProgram` wants `staff` in every menu: the staff is a record of its own. With the
  `personnel` module the item is Personel as before; without it the page is the staff's list (name, role, phone,
  in the calendar or not), which was Ayarlar › Personel ve usta.
- Ayarlar is the closed list of TASARIM section 2 (Firma, Mesaj metinleri, İçe ve dışa aktarma, Yedekleme, Örnek veri,
  Lisans). The rest are tabs after the states of their subject's page: İş türleri, Ölçüm formları and Kurallar (Onay
  eşiği) on İş emirleri; Kurallar (Öncelik kuralları) on Çağrılar; Markalar on Müşteriler; Kurallar (Parça
  kalitesi ve destek) on Parça ve stok; Kurallar (Prim kuralları) on Personel; Raf düzeni and Kurallar (Sezon ve
  eşikler) on Lastik deposu. No data, channel or schema changes.
- Ayarlar › İçe ve dışa aktarma has the export its name says: the main records in one Excel file.
- A small list's button and dialog are "Yeni …" (Yeni iş türü, Yeni kural, Yeni marka, Yeni arıza kodu, Yeni blok, Yeni
  personel), and so is the services page's: Yeni hizmet. The fault codes are a titled card, its button at the right.
- Bugün's boxes begin their line with a capital: "Bugünkü saha işi", "60 gözden boş olan".
- A plate and a bin keep one line in Lastik deposu's lists.
- Every text, hint, help article and the first steps' list name the new places.
- Peer: `@handijitcom/app-kit` ^8.4.1 (`ListPage`'s `panel`, `RulesPanel`, the closed `SettingsPage`; a wizard asks
  before any way out drops what was entered), with `@handijitcom/data` ^2.14.0 and `@handijitcom/tr-codes` ^1.4.0.
- A program names app-kit's own version in its `overrides` (`"@handijitcom/app-kit": "$@handijitcom/app-kit"`):
  `@handijitcom/domain-treasury` 2 asks for app-kit 7 at most, though it works with 8.
- Peer: `@handijitcom/engine-kit` ^2.13.0: a file's rows are taken in any order, a large file imports in seconds, and
  what a form refuses is said in Turkish.
- Peer: `@handijitcom/electron` ^2.4.1: a copy button's text reaches the clipboard.
- Peer: `@handijitcom/ui` ^4.19.2: a chosen tab past the edge comes into view; Enter in a searched choice
  (customer, device, part, service) never takes a row of the list before the typed text, and the choice is kept
  when the user goes straight on to the next field; a refused save's sentence comes into view in a long form.

### Removed

- The route `settings` with the sections `staff`, `racks`, `season`, `work-types`, `quality-classes`,
  `approval-threshold`, `faults`, `measurements`, `priority` and `prim-rules`; `texts` is `messages`, `import` is
  `transfer`.

### Fixed

- Every dialog that writes is app-kit's `WriteFormDialog`: greyed with its reason while the program is read-only, and
  asked about before what was typed is dropped, by the window's close too.
- İçe aktarma ended in a blank screen at its preview, so no file could be imported from a program's page. The page is
  app-kit's `ImportPage` over the engine's own records and answers: leaving it asks once a file is chosen, another kind keeps the file, and
  "Geri al" of an earlier import leaves the one under way alone.
- Araç kabul, Cihaz kabul and Takım kabul: photos dropped but not yet attached, and a set's fields changed after it
  was taken in, were left behind without a question. Every step now counts what it holds; an intake opened with its
  code already filled asks nothing until something is entered.
- "Ödenmemiş alacaklar" (`billing.receivables`) sums every debtor; it stopped at the first 2,000.
- A searched choice (customer, part, service, fault code) keeps the answer of the last text only and tells the
  `Combobox` while it is awaited (`isLoading`): fast typing and Enter took the first row of the list before, another
  record.

## [13.8.1] - 2026-12-22

### Fixed

- A work order's Fotoğraflar tab has one primary button, the order's next step; "Dosya ekle" is a secondary one
  (`@handijitcom/domain-attachment` ^1.8.0).

## [13.8.0] - 2026-12-22

### Added

- A work order's and a tyre set's Fotoğraflar tab is domain-attachment's panel (`AttachmentPanel`,
  ^1.6.0): a file that is not a photo stands under its own name and type with an "Aç" button, one whose
  file is gone is marked with main's sentence; the viewer, renaming, new versions, locking, saving
  a copy and undoable removal come with it. A file is opened by its document's id only, as a read-only
  copy; a type that runs code is never opened. The copies of the last run are cleared at the start.

### Changed

- Main's channels `attachments:add` and `attachments:preview` are one, `attachments:files` (a method
  of the attachment page service with its arguments). A program that spreads `serviceProgramOptions`
  and `exposeServiceProgramBridge` changes nothing.
- Peers: `@handijitcom/app-kit` ^7.6.0 (with `@handijitcom/ui` ^4.18.2), `@handijitcom/data` ^2.11.1,
  `@handijitcom/engine-kit` ^2.5.0, `@handijitcom/domain-attachment` ^1.7.1. A backup's files come from
  the attachment module itself.

### Fixed

- The backup at close is taken: the program ended before it was done, so none was (app-kit 7.6). What the
  cut backups left in the backup folder is removed (data 2.11.1).
- A data file that does not open is a screen with the last sound backups, and a backup is restored from any
  folder (app-kit 7.6).

## [13.7.1] - 2026-12-22

### Fixed

- A backup carries attachments of every type (`@handijitcom/engine-kit` ^2.4.1, which needs
  `@handijitcom/data` ^2.10.0). Only JPEG, PNG, WebP and PDF went in: a Word, Excel, text or XML
  file attached to a work order was left out without a word. A backup taken by an earlier version
  stays without them, so a new one is to be taken after the update.

## [13.7.0] - 2026-12-22

### Added

- "Alış fiyatı eksik": a stocked part without a purchase price, or whose stock on hand was entered
  without one (its average cost is 0). `catalog.product` answers it (`cost_missing`, read-only) and
  filters by it (`cost-missing`); `parts.part.view` answers `costMissing`. Parça ve stok offers the
  filter while there are such parts and marks each with "Fiyatı gir"; the part page says it and
  opens the card's form.
- A part's Hareketler is paged (100 a page): movements past the first 200 were not reachable.

### Changed

- The purchase price is labelled "Alış fiyatı (KDV hariç)", on the part page, in its form and in
  the export; the import still knows a file's "Alış fiyatı" column.
- `@handijitcom/data` ^2.6.1: "Geri al" no longer takes back an unrelated write after an undone
  transaction.

### Fixed

- Stock entered (`parts.stock.enter`) or received (`parts.receive`) for a part without a purchase
  price came in at a cost of 0 and pulled the part's average down. It now comes in at the average,
  which stays. Movements already written are left as they are.
- A report's printout named its filters' choices (İş türü, Usta, Personel) by their ids; it names
  them.
- Saving a part's card, a service's card or a form template reset the fields its form does not
  show (state, description, shelf life, issue rule, weight and others). They are kept; an optional
  input left out of `catalog.service.save` keeps the card's value and `null` clears it.
- Removing a part or a service that is in use answered as removed while it stayed; the refusal is
  answered (`CONFLICT`, `productInUse`).
- `catalog.product:list` with two or more kinds listed every kind.

## [13.6.0] - 2026-12-20

### Added

- "WhatsApp'ı metinle aç" (ORTAK §13: the program sends nothing; app-kit 7.1's `WhatsAppDialog`).
  Ayarlar > Mesaj metinleri in every program: Randevu teyidi, Randevu hatırlatması, Hazır
  bildirimi, Onay listesi (with the approval module) and Bakım zamanı (with Bakımı gelenler or
  Hatırlatmalar), beside a tyre hotel's Sezon daveti and Teslim alınmayan takım bildirimi; each
  names the marks it fills in the program's words. The settings `messaging.text.*` carry the
  engine's words (a device's); a vehicle program gives its own. A work order's "Müşteriye mesaj
  yaz" offers the texts that fit it (an appointment ahead, a job that is ready, the lines awaiting
  the customer's answer with their amounts); Bakımı gelenler and Hatırlatmalar carry a message
  button beside a maintenance's phone, Atölye > Randevular one per appointment with a customer.
  No payment reminder.
- `MESSAGE_TEXTS`, `fillMessage` and `COMMON_MARKS`; the operation `messaging.recipient` (an
  account's name and phone); a recall row names its object (`object_name`).
- "e-Arşiv portalına aktar" on an issued e-Arşiv invoice's e-Belge card: GİB's free portal takes no
  file, so the invoice is laid out as the portal's invoice form, part by part in its order
  (`billing.invoice.eArchive.portal`, domain-commercial-document 2.2's `eArchivePortalSheet`),
  each value with its copy button and what to fix first; "Numarayı yaz" opens e-Belge bilgisi
  empty for the number and ETTN the portal gave.

### Changed

- Sezon daveti's "Davet metni" is the standard message dialog: WhatsApp'ı aç or Metni kopyala, and
  either marks the row invited.
- The invoice's Özet is two cards: the invoice, and an issued invoice's e-Belge.
- `@handijitcom/app-kit` ^7.1.0, `@handijitcom/domain-commercial-document` ^2.2.0 and
  `@handijitcom/ui` ^4.14.0 (app-kit 7's floor: the white light page).

## [13.5.2] - 2026-12-20

### Fixed

- Removing the sample data (`sample.clear`) left the journal's chain broken: `sample.load` marked
  every new row of a one-key table, the journal's entries included, and the removal deleted
  them. The load leaves data's own bookkeeping out (`isSampleable`, `@handijitcom/data` 2.6); a
  file an earlier version broke is relinked once when it opens. The chain verifies after the
  removal, a backup and its restore (scenario "S12: the sample data removed").
- A number series the sample started (the work order's, an invoice's) started again at 1 with
  the removal even when a real record had taken a number from it meanwhile, so that number was
  given again and the save hit the unique number. It starts again only when untouched since the
  sample, and counts on otherwise.
- Marka hakedişi's month and brand, and Saha dönüşü's technician and day, stand side by side at
  the title's right (`hd-service-filters`, each as wide as a toolbar filter), not one under the
  other.

### Changed

- `@handijitcom/data` ^2.6.0.

## [13.5.1] - 2026-12-20

### Fixed

- R39 Ölçüm karşılaştırması names a measurement by its field's label and unit as the form gives
  them ("Gaz giriş basıncı (mbar)"), never by its code (`gaz_basinci`).

## [13.5.0] - 2026-12-20

### Added

- **The sample's measurements** (`WorkshopSampleData.measurements`, `SampleMeasurement`): a
  sector's measurement form filled on the sample's done jobs of its work types, each job the
  next turn of its values by field code (a number as read, kept as the form's `Qty4`; a yes/no,
  a choice's code, a note); a `null` turn leaves that job without the form, a form the file does
  not have is passed over. The rows go with the sample (`sample.clear`). Kombi servis: the yanma
  ölçümü (one out of its bands), the klima's maintenance and its gas refills, one unit twice
  within the year (Kaçak şüphesi).

### Changed

- A filled measurement form is stamped at the company's moment (`forms.measurement.save`): a
  sample's past job keeps its own day, so a device's Ölçümler and the measurement reports read
  them in order; outside a sample load it is now, as before.

## [13.4.1] - 2026-12-20

### Fixed

- Bugün's first-run tip says what every tile does: "Her kutu saydığı listeyi açar." (a call-led
  program's tiles open calls, Gün planı and reminders, not a work order list).
- An object's last job reads "Son servis" in a program without an intake (the technician goes to
  the device), "Son gelişi" in the workshop: the objects list, the object's page and its card.
- A montaj paketi's included quantity shows its part's unit ("4 m", "1 adet");
  `catalog.service.get`'s parts carry `unit`.

## [13.4.0] - 2026-12-20

Teknik servis's numbers and sample: its service slips numbered in its word, its quotes and a job
at an outside service; Marka hakedişi's filters in sight.

### Added

- `ServiceSector.workOrderPrefix`: a sector numbers its work orders in its own word (teknik servis
  `SF000001`); default `IE`.
- The sample takes quotes (`WorkshopSampleData.quotes`: a customer's subject, options and lines,
  a draft, given or thought over) and a job in work out at an outside service with its package
  (`WorkshopSampleData.external`); the field jobs' fee was agreed on the phone (approved).

### Fixed

- A quote's Özet names its call and its work order only when it has them; its deposit's amount
  reads in TL.
- The calendars' unassigned jobs (Atölye, Gün planı) leave out a done job waiting to be handed
  over: nothing is left to plan.
- Marka hakedişi's month and brand stand at the title's right, in sight when the month has no
  claim (TASARIM R2); the page's search finds a claim by its customer or its number.
- Ziyaret uyumu (the contracts' visits report) names the work order in the sector's word.

## [13.3.0] - 2026-12-20

### Added

- The work under way in the sector's words: terms `workOrder.inProgress` (the status, default
  "Onarımda"), `workOrder.workStage` (the stage bar's step, default "Onarım") and
  `workOrder.intakeStage` (the bar's first step, default "Kabul"); `workOrderStatus(status,
term)` names the status with them on every screen (a tyre hotel's "Montajda", "Montaj"; a
  call-led program's "Açık").
- `Debts.invoiceLine` and `accountLine(account, document, own)`: the account line of a document
  from its own debt's rows. Peer `@handijitcom/doc-template` ^1.4.0: the engine's templates reach
  the files already installed (a template nobody changed takes the new text).

### Fixed

- The account line of a delivery slip, an invoice or a work order paid at the delivery read
  "Önceki borcunuz … alacaklı": it took the balance after the payment less the document. It is
  now "Önceki borcunuz + Bu belge − Ödenen = Toplam borcunuz": the balance before the document's
  first debt, the document, what was paid since and its deposits ("Ödenen" only when something
  was), and their sum; a later document's debt stays on its own slip.
- A kept item's undo steps ("… alındı", "… rafa yerleşti", "… teslime hazır", "… göze kondu") and
  its sentences (a removed record, a closed work order's refusal) say the sector's word
  (`custody`) instead of "Emanet".

## [13.2.2] - 2026-12-20

### Fixed

- A periodic maintenance job of a field work type completes its object's plan when it is done
  on site (Saha dönüşü's Tamamlandı, or the job's own step), once: its later hand-over adds no
  second completion. A workshop job still counts at its hand-over. Kombi servis's yearly
  maintenance counts from the day it was done and the device leaves the reminders then.
- Müşteriler › Hatırlatmalar: a row marked with "Aradım" reads "Arandı".

## [13.2.1] - 2026-12-20

### Fixed

- A device's number field (a type's own field, "Kapasite (BTU/h)") is grouped at rest ("12.000")
  and plain while typed, as the engine's other quantities; a required one left empty asks to
  write it ("Kapasite yazın."), a choice to pick it.
- A call's device in the caller's words (no device of the program) reads "Cihaz bilgisi"; a
  call's registered device is "Cihaz", its link opening the device.

## [13.2.0] - 2026-12-20

Kombi servis's modules (program-docs `ux/service-and-work-order.md` 1.4): a call-led program
without an intake, devices with their type's own fields, the measurement forms, the fault code
library, the montaj paketleri, Öncelik kuralları, the sector's own reports and Bugün's call tiles.

### Added

- **A program without an intake** (`ServiceProgramProfile.intake` optional; kombi servis): its job
  starts with a call. Bugün's and İş emirleri's main action is "Yeni çağrı"
  (`{ view: "calls", isNew: true }` opens the dialog at once); an object's identity is its serial number
  (`objectIdentity`); `intakeOf(profile)` for the screens of a program that keeps objects in
  custody (`safekeeping` needs the intake). A known caller's only device becomes the call's
  (`request.create`), so the job converted from it has its device.
- **Devices** (`ServiceSector.objectTypes`, defined at every start with their own fields,
  `domain-custom-field`): Müşteriler › Cihazlar and the customer's page add a device with "Yeni
  cihaz" (type, serial number, brand and model, the type's fields); the device's page shows them
  (`asset.device.types`, `.get`, `.save`). A device type's maintenance (`asset.planDefaults` with
  `objectType`: every N months, or every year before a season day, `seasonStart`) is every device's
  (`asset.device.plans.ensure`, `.plan.start`).
- **Measurement forms** (profile module `measurements`): a work order's and a device's Ölçümler
  (each form of the device's type, this job's values beside the previous ones and the band, only
  what is out of normal typed; `forms.measurement.*`), Ayarlar › Ölçüm formları ve sınırları
  (`forms.limits.save` publishes a new revision), a form filled again within a sector's days marks
  the device (`forms.repeatWarnings`: kombi's leak suspicion). A measurement form holds at most
  seven fields (one dialog's). Saha dönüşü has "Ölçüm" and "Parça" on an open job's row.
- **Fault codes** (profile module `faults`): Ayarlar › Markalar ve arıza kodları (with `warranty`
  the brand's warranty months too: "Markalar, garanti ve arıza kodları"), a work order's Arıza
  kodu on its Özet (`catalog.faultCode.search`, `workorder.fault.get`, `.set`).
- **Montaj paketleri** (Parça ve stok's `partsTabs` id `packages`, the `package` page): a Hizmet
  card whose price includes its parts up to their quantities (`catalog.service.save` `isPackage`,
  code `MP-000001`). Picked on a work order its parts come at no price; a part used beyond the
  package gets its "Paket aşımı" line (kind `surcharge`) at the part's price, set again as the
  line changes; the package's line takes its parts' lines with it (`workorder.line.remove` answers
  `{ along }`).
- **Ayarlar › Öncelik kuralları** (a program with Çağrılar): the points of each answer of the call
  form, on or off, a new rule for an answer (`request.rule.list`, `.save`); a change scores the open
  calls again. The setting `request.workType` preselects a call's "… çevir".
- **Bugün of a call-led program**: the tiles `calls.urgent` (Acil çağrılar), `calls.callback`
  (Geri aranacaklar) and `recalls` (the reminder list), read by `request.today`; a tile names the
  screen it opens (`field.today` reads "Gün planı"). A tile that opens a screen the profile has not
  is refused (`defineServiceProgram`).
- **Sector reports** (`ServiceSector.reports`, `SectorReport`): a sector's own reports on the
  engine's query, listed under their modules (kombi servis: R42 Arıza kodu ve parça sıklığı, R43
  Gaz dolumu ve kaçak şüphesi). The contract module's R12 (renewals and the lost), R13 (visits
  kept) and R25 (the fee's accruals by age).
- **Sample**: a device's own fields (`SampleDevice.custom`), its type's jobs (`SampleJob.objectType`),
  materials of no brand (`materials`), maintenance contracts (`contracts`) and montaj paketleri
  (`packages`).
- Schema step `SERVICE_STEP_FAULT_PACKAGE_SQL`: `service_work_order_fault`, `service_package`,
  `service_package_use`.

### Changed

- A new work type from Ayarlar › İş türleri takes the sector's flow and first stage set
  (`workorder.type.defaults`).
- Gün planı opens the tab its route names; Saha dönüşü's technician and day stand at the title's
  right, the first technician by name with jobs that day chosen (as a call's "… çevir" offers
  them).
- A brand's warranty months read "Garanti süresi (ay)" with the legal two years' note.
- "Bakım kartı yazdır" is a vehicle's only; a contract's paid fee shows its remainder as 0,00 TL;
  a fault code reads its meaning first ("İlk çalıştırmada ateşleme olmadı. (Vaillant, kod F.28)").
- Müşteriler › Hatırlatmalar: a row opens its object (else its customer); a row still to call is
  marked with its "Aradım" button (a double-click no longer marks it).

## [13.1.1] - 2026-12-20

### Fixed

- The device page's support period is three values: how long it holds, the repair that gives it
  (its number opens it) and the lines it covers; the number alone is the link, and the words
  around it keep their spaces.

## [13.1.0] - 2026-12-20

e-Fatura and e-Arşiv invoices (ORTAK §13): an issued invoice as GİB's UBL-TR file for the user's
own integrator, numbered the way its customer is, and the e-document issued for it recorded on it.
Nothing connects to GİB or to an integrator.

### Added

- **The e-Fatura series** `EFT` (`eDocumentType` `efatura`), made once beside the presets (a prefix
  a user already took leaves it to Settings). `billing.invoice.issue` numbers a customer marked as
  a registered e-Fatura user's invoice from it (`TEMELFATURA`) and anyone else's from the default
  series (`EARSIVFATURA`): GİB has e-Arşiv invoices use other prefixes than e-Fatura ones.
- **`billing.invoice.eInvoice.check`** (read): e-Fatura or e-Arşiv, what keeps the file from being
  written (worded with where to fix it: Ayarlar > Firma, the customer's card), the file's number
  and ETTN and the recorded e-document. **`billing.invoice.eInvoice`** (read): the file
  (domain-commercial-document's `eInvoiceXml`, the company as the supplier, the customer's card as
  it is now as the buyer). **`billing.invoice.eDocument`** (`service.billing.issue`): the e-document's
  number and ETTN recorded on the invoice (domain-commercial-document's `recordEDocument`).
- **Main's `outputs:e-invoice`**: the file saved where the user picks ("e-Fatura XML dosyasını
  kaydedin"); a refusal comes back as its sentence.
- **The invoice page**: "e-Fatura XML olarak kaydet" beside the next step, "e-Belge bilgisi" in the
  menu (FormDialog 480: e-Belge no, ETTN; the file's suggested), and on Özet the e-Belge kind, number,
  ETTN, what to fix and how the file is uploaded. The invoice list has an "e-Belge no" column
  (`e_document_number`, `e_document_uuid` on the invoice record) and the customer's statement names
  the e-document after the invoice ("Fatura SFT… · e-Belge …").
- **The customer's card**: `tax_office`, `address`, `district`, `city` and `e_invoice` (domain-party's
  `eInvoiceStatus`: `einvoice`, else `earchive`) on `party.account`, edited in its own "Fatura
  bilgileri" dialog; the import and export carry them.
- **Ayarlar > Firma**: İlçe, İl, Posta kodu, and for a company identified by its owner's TCKN the
  owner's first and last name (`shell.company.save`, data_company's new columns).

### Changed

- Peers `@handijitcom/data` ^2.5.0 and `@handijitcom/domain-commercial-document` ^2.1.0.

## [13.0.0] - 2026-12-20

A device program's screens and rules (telefon tamiri; program-docs `ux/service-and-work-order.md`
section 1.3).

### Added

- **Profile:** `intake.fields` (the program's own intake fields), `workOrderTabs` (`open`,
  `approval`, `parts`, `arrived`, `external`, `ready`, `deferred`, `all`, each with an optional
  name; "all" last) and `workOrderBoard` (the list's Pano view beside it), `partsTabs`
  (`products`, `model-prices`, `movements`, `to-order`, `orders`, `receive`), `qualityClasses` and
  `approvalThreshold`; `DEFAULT_WORK_ORDER_TABS`, `DEFAULT_PARTS_TABS`, `workOrderTabId`.
- **Intake fields:** schema step 6, `service_work_order_field` (one row a work order and key);
  `workorder.fields.get` and `.save` (an empty value removes the field); `intake.finish` takes
  `fields`; the work order's Özet shows them and its "Şikâyeti ve yapılanı düzenle" edits them.
- **Device intake:** no meter for a device (the wizard, the Özet, the printouts' object block);
  the device intake label (`@handijitcom/barcode` `deviceIntakeLabelDocument`: the device's name,
  "IMEI …" or "Seri no …"); the print buttons say the intake's name ("Cihaz kabul fişini
  yazdır"); the help article says the program's fields.
- **IMEI:** setting `asset.imeiTypes`: an object type's all-digit code must be a valid IMEI
  (`imeiInvalid`) and is kept bare; `intake.start` finds an IMEI typed with spaces or hyphens; an
  unknown IMEI's quick registration preselects the first of those types (a phone).
- **Model fiyatları:** a model price is a Hizmet card with the device model (product code kind
  `model`, `MODEL_CODE_KIND`) and its part's quality class; `catalog.service.list` takes `device`
  (its model's prices first, marked `fits`; `modelFits`, `modelKey`) and answers `model`,
  `qualityClass` and `supportDays`, `catalog.service.save` takes them; Parça ve stok's "Model
  fiyatları" tab and "Model fiyatı ekle"; Kalem ekle's "Model fiyatı (listeden)"; the labour line
  of a model price keeps its class (`part_class`).
- **Quality classes:** setting `catalog.qualityClasses` (`{ code, label, supportDays }`;
  `qualityClassesOf`, `addedQualityClasses`, `DEFAULT_QUALITY_CLASSES`): a sector's classes join
  domain-product's; Ayarlar > "Parça kalitesi ve destek"; the part's form, page and list show the
  class and its days; the delivery slip prints each line's class and support days.
- **Support periods** (`warranty`): `warranty.supportPeriod.check` (an object's longest-running
  period: the repair, its type, its lines, the last day, the days left) and `.list` (each
  object's last day); the device page's "Destek süresi", the devices list's column, the intake's
  notice and "Garantili dönüş" (`intake.finish`'s `supportReturn`: domain-work-order's free
  revisit of the repair, with its work type, a confirmed return job; refused as `supportOver` once
  the period is over). Permissions `service.warranty.read` and `.write`.
- **Ayarlar > Onay eşiği** (`approval.autoThreshold`), for a program with `approval`.
- **Bugün:** home tile `parts` (Parça bekleyen, the work orders waiting for a part).
- **Intake:** setting `intake.workType`, the work type its "İş türü" starts with (a sector's usual
  job; none by default).
- **Ertelenen işler of an object:** its page's "Ertelenen işler" tab (each line put off, its work
  order a link); the intake's Şikâyet ve kabul lists the found object's deferred lines, the ticked
  ones move into the new work order (`intake.finish`'s `deferred`), and its first step's notice
  counts them. A free return takes none (`supportReturnDeferred`).
- **Words:** the work order's cases and its printout's title (`workOrder.gen`, `.dat`, `.abl`,
  `.document`); texts take `{lower:key}`; the reports (`{workOrder}`, `{resource}` marks, their SQL
  labels included), the Bugün tiles, the printouts ("Onarım no"), the work order printout's name,
  Personel's screens and the help say the sector's work order and technician.

### Breaking

- A sector that renames the work order gives `workOrder.gen`, `.dat`, `.abl` and `.document` as
  well (`termGaps`, the data host's start).

### Fixed

- The intake's print buttons stand apart (they touched).
- "İş emrine çevir" and the Ertelenen list's empty text take the dative of the sector's word
  (`workOrder.dat`) instead of a hand-written suffix ("Onarıma", not "Onarıme").
- An unknown code's notice names the identity as in a sentence ("Bu IMEI ya da seri no kayıtlı
  değil", not "imeı").
- The intake's summary has no "Şikâyet kategorisi" when the program lists none.

### Changed

- A printout's object block shows a meter only for a type that has one ("Kilometre –" for a
  vehicle without a reading; nothing for a phone).
- The intake's undo step is "Kabul" (a device's intake is not an "Araç kabulü").
- Peers: `@handijitcom/tr` ^1.3.0, `@handijitcom/barcode` ^2.1.0.

## [12.1.0] - 2026-12-20

Teknik servis's modules (ux/service-and-work-order.md 1.2): Gün planı and Saha dönüşü, the external
service and Gönderimler, Garantili jobs and Marka hakedişi, Teklifler, and Bugün's call and field
tiles.

### Added

- **Gün planı** (menu `day-plan`, the field module; ux/service-and-work-order.md 1.2): Takvim,
  the technicians by day with the field jobs (a job of the pool dropped on an hour is planned
  there; `planning.board` takes `flow: "workshop" | "field"`), and Saha dönüşü, a technician's day
  written back in one go: each job done unless said otherwise (Parça bekliyor, Bugün yapılmadı),
  what was done and the cash collected (`field.return.save`, each job in its own transaction, a
  refused one said in its row). `field.day` reads a day's field jobs with their technician,
  customer, address (the job's location, else the caller's words, else the customer's first
  address) and device; `field.papers` says which papers a job has. The printouts `day-list` (a
  technician's day), `field-form` (one job: the customer, the address, the device, the complaint,
  the last intervention, ruled lines for what was done) and `installation-report` (Kurulum
  tutanağı of the work types of the setting `workorder.installationTypes`); a field job's work
  order shows "Saha formu yazdır", a done installation "Kurulum tutanağı yazdır".
- **External service** (S37): "Dış servise gönder" (the place, the day expected back, the package;
  the dispatch slip `external-dispatch`, A5, numbered `DS-000001`), "Dış servisten döndü" (the day,
  the cost and, at the customer's price, a line of the work order), a package received by its
  devices' labels, and a dispatch called back (`workorder.external.send`, `.return`, `.cancel`,
  `.receivePackage`, `.list`). While a device is out its work order is neither resumed nor
  cancelled by hand (the requirement `service.open_external_job`). **Gönderimler** (menu
  `shipments`, `ShipmentsPage`): Dış serviste, Dönenler, Tümü, late ones red, "Paket teslim al".
- **Warranty** (the profile module `warranty`): "Garantili yap" on a work order (the brand whose
  warranty it is under, suggested from the device's brand and its installation or sale day plus
  the brand's months; the brand's paying company made from its name the first time) and
  "Ücretliye çevir"; a completed warranty job writes its brand's claim (the covered lines' net),
  listed on Kasa ve faturalar > **Marka hakedişi** by month and brand, printed and written to Excel
  (`brand-claims`) and marked reported, paid or rejected (`warranty.suggest`,
  `warranty.coverage.set`, `warranty.brandClaim.list`, `.reported`, `.paid`,
  `.rejected`).
- **Teklifler** (the sales module; customerTabs `quotes`, the `quote` page; S09, S19): a quote is
  domain-commercial-document's `quote` with one to four options, each with its own lines (İşçilik
  or Parça, a Hizmet or a part from the list, or free words) and totals; "Teklifi yazdır" gives it
  (numbered `TKL…`, the printout `quote`, A4), then the customer's decision: Düşünüyor, Reddedildi
  or Kaybedildi with the reason of `sales.lostReasons`, or "Kabul edildi" with an option: its work
  order with that option's lines (a Hizmet card through `workorder.line.addService`, once per unit,
  so its parts come along) and the deposit taken on it. A given quote changes by a new revision
  ("Yeni sürüm"), compared line by line with the one before (Sürümler). A call becomes a quote
  ("Teklif hazırla", `request.quote`). Operations `sales.quote.list`, `.counts`, `.get`, `.reasons`,
  `.create`, `.save`, `.line.save`, `.line.remove`, `.option.add`, `.option.rename`,
  `.option.remove`, `.option.discussed`, `.give`, `.decide`, `.revise`, `.compare`, `.accept`;
  settings `sales.validDays` (15) and `sales.lostReasons`.
- The device sample takes the brands (one job in hand under the first brand's warranty) and the
  first technician's field jobs of the day, each from its call; its devices carry an installation
  day.

### Changed

- Atölye's calendar and Gün planı's share `usePlanCalendar` (plan-calendar.tsx).
- The engine's printouts carry no signature boxes.
- Every menu item has its screen: `MENU_WITHOUT_SCREEN` is gone.
- A converted call reads "<work order term>ne döndü" or "Teklife döndü" (no hard-coded
  "Servis fişi"); the engine's `/react` entry exports `tourTargets`, the guided tours' targets
  every program shares.

## [12.0.0] - 2026-12-20

Lastik oteli (ux/service-and-work-order.md 1.1): the tyre hotel's screens, the season's
invitations, Bugün and the staff as a profile draws them, and the customer's approval as a module
of the profile.

### Changed

- **Breaking: `approval` is a module of the profile** (`ServiceModuleId`,
  `SERVICE_PROFILE_MODULES`). A program without it (kombi servis, lastik oteli) draws no Onaya
  gönder, Müşteri onayı tab, Onay stage or column, Onay bekleyen tab or tile, and never calls
  `approval.*`. A profile whose program asks the customer's approval lists `"approval"` in its
  `modules` (oto servis, teknik servis, telefon tamiri).
- A kept item taken in but not yet on a bin reads "Rafa konmadı" (amber); one taken out of its
  bin "Teslime hazır".
- A tyre hotel's vehicle page takes a set in with the intake's own button ("Takım kabul"), the
  plate filled in, and a kept set's row opens its page; the old dialog is gone. A vehicle's
  maintenance interval and card show only in a program with Bakımı gelenler (`maintenance` in
  its menu).
- The parts page takes its menu item's name and the sector's word for its goods ("Ürün ve stok",
  "Ürünler").
- The help article "Sıradaki adım" names the steps of a program without the approval.
- Sözleşmeler where the contracts are storage fees (`contract.kinds` `["safekeeping"]`): Yeni
  sözleşme asks no Bakım sıklığı and covers no objects, the list has no Sıradaki ziyaret column,
  a storage contract's page has no Kapsam or Ziyaretler tab and no "Kapsama … ekle".
- The safekeeping slips take the program's word for a kept item and print no signature boxes
  (peer `@handijitcom/domain-safekeeping` ^1.1.0). A kept item's label names its vehicle's plate
  before its owner.

### Added

- **Takım kabul** (`ServiceIntake.receives: "tyre-set"`, `TyreIntakeWizard`): the vehicle and its
  owner (found by the plate or registered on the spot; the sets it keeps are said), the set (its
  size with its load index as the sidewall writes it, brand, season, count, DOT week, tread,
  rims), its photos, then its bin (the first free one suggested; typed or scanned) and its label;
  "Takımı rafa koy" places it, prints the label and opens the set's page. No work order.
- `profile.workOrderIntake`: İş emirleri's "Yeni …" when the intake keeps a set (lastik oteli's
  "Araç kabul"), the route `work-order-intake`.
- **Lastik deposu** (menu `storage`, `StoragePage`): Saklanan takımlar, Bugün çıkacak, Raf
  doluluğu (a row per shelf, a column per bin, the free bins under it), Sezon daveti (Davet
  metni, Aradım, Randevu ver, Arama listesini yazdır) and Teslim alınmayanlar (Bildirim kaydı,
  one or the chosen sets). A set's page (`storage-item`, `StorageItemPage`): Rafa koy or Teslim et
  (the label scanned), Etiketi yazdır, Fişi yazdır, Gözü değiştir, Teslime hazırla, Araç kabul,
  Düzenle; Özet, Fotoğraflar, Geçmiş.
- **Bugün from the profile** (`profile.home`: `tiles`, `nextUp`; `HomeTileId`): each tile is its
  module's (the workshop's inside, approval, arrived, ready, receivables; the tyre hotel's
  storage.out, storage.appointments, storage.uncollected, storage.free); the list is the work
  orders or the sets going out today. Left out, the workshop's Bugün.
- **Ayarlar > Personel ve usta** in a program without Personel: the staff and their place in the
  plan. A tyre hotel's Raf düzeni (blocks of shelves and bins at once, `A-01-01`), Sezon ve
  eşikler and Mesaj metinleri.
- **The season's invitations** (`recall`, with `safekeeping`): a tyre set still on the shelf is
  listed in its season's window (`recall.seasons`, `recall.seasonLeadDays`), once a season; a set
  taken in after its season began is not; `recall.season.slot` suggests the first day under the
  day's capacity (`recall.seasonCapacity`, `recall.seasonSlotMinutes`, Sunday left out); a booking
  plans the set out on its day; a hand-back closes its rows (event `safekeeping.item.released`).
  Recall rows name their customer, plate and source.
- Operations `safekeeping.view.list` / `.get` / `.today`, `safekeeping.layout` /
  `.layout.addBlock` / `.layout.removeBlock`, `safekeeping.move`, `safekeeping.bins.free`;
  `safekeeping.occupancy`'s cells name their shelf.
- Settings `safekeeping.kind`, `safekeeping.treadMin` (3 mm), `safekeeping.maxAgeYears` (6),
  `safekeeping.noticeText`, `recall.seasonText`: a set at or under the tread, or that old by its
  DOT week, reads "Değişim önerilir".
- Report R41 "Diş derinliği geçmişi" in a program that keeps tyre sets.
- `WorkshopSampleData.maintenancePlans` and `.appointmentNote`.
- `ServiceStartOptions.settings` (the sector's settings, `JobSpec.when`): where the contracts
  are storage fees alone, the scheduler runs no contract visits' job.

### Fixed

- Atölye's Takvim and Randevular open an appointment in its own dialog (its day, hour, usta and
  note); the calendar opened an empty work order page.
- A list row's buttons keep their labels on one line (Bakımı gelenler, Sezon daveti).
- The workshop sample works with fewer than four technicians (the coming days' appointments and
  the staff's entries take them in turn).

## [11.3.0] - 2026-12-20

Contracts (engine document section 5.2 `contract`): a customer's maintenance contract with its
term, its period fee and how it is paid, the objects it covers and how often each is visited; its
visits over the 90 days ahead, each with a planned work order on the contract's coverage; its fee's
month by month accrual on the customer's account.

### Added

- **The `contract` module's operations** on `@handijitcom/domain-contract` and
  `@handijitcom/domain-billing-schedule`: `contract.list` (with the status a list shows: Taslak,
  Yürürlükte, Yenileme yaklaşıyor, Yenilendi, Tahakkuk gecikti, Bitti, Feshedildi, Yenilenmedi),
  `contract.counts`, `contract.get` (its scope, visits and accrual lines), `contract.save` (a new
  one is a draft numbered `SZ-000001`, covering the objects given at the frequency given; a term in
  force moves only by `contract.renew` or an ending), `contract.activate` (its fee's schedule and its
  first visits), `contract.scope.add` and `contract.scope.remove`, `contract.renew` (a new term, the
  fee with its increase), `contract.terminate`, `contract.markLost`, `contract.remove` (a draft),
  `contract.visits.generate`, `contract.renewal.scan`, `contract.accrual.preview`,
  `contract.accrual.run` (`service.billing.write`) and `contract.overdue.list`.
- **Visits**: each visit of the 90-day horizon opens its work order: the work type the object's
  type takes (`contract.visitWorkTypes`, else the first of `maintenance.workTypes`), the contract's
  coverage (`contract`), planned on its day at 09:00. The work order completed marks the visit done,
  cancelled cancels it; a scope line removed or the contract closed cancels its planned visits and
  their work orders not yet started.
- **Accrual**: one line per period of the payment pattern (Aylık, 3 aylık, 6 aylık, Yıllık), due on
  the period's first day, charged by the user's monthly run (Sözleşmeler › Tahakkuk et); a period is
  charged once however often the run is made. The line is the customer's debt (ORTAK §17): the
  statement names it "Sözleşme SZ-000001 · Kasım 2026" and opens the contract.
- **Jobs**: `contract.visits.generate` (the horizon rolls on) and `contract.renewal.scan` (a renewal
  task on its day; a contract past its end that nobody renewed has ended), nightly and at start.
- **Screens**: Müşteriler › Sözleşmeler (a profile's `customerTabs: "contracts"`) with Yeni sözleşme
  and Tahakkuk et; the contract's page (Özet, Kapsam, Ziyaretler, Tahakkuk; Yürürlüğe al, Yenile,
  Tahsil et, Kapsama ekle, Düzenle, Kapsam notları, Feshet, Yenilenmedi olarak işaretle, Sil).
- Settings `contract.kinds` (the kinds a program offers, default `maintenance`) and
  `contract.visitWorkTypes`; permissions `service.contract.read` and `service.contract.write`.
- Scenario S08 and the contract's words (`contractStatus`, `visitStatus`, `accrualStatus`,
  `periodRule`, `frequencyOfRule`, `monthLabel`, `CONTRACT_KIND_OPTIONS`, `PAYMENT_TERM_OPTIONS`,
  `VISIT_FREQUENCY_OPTIONS`).

## [11.2.0] - 2026-12-20

Çağrılar: the request module (engine document section 5.2 request; ux/service-and-work-order.md
1.2), and the sample of a device program.

### Added

- **The request module** (`request`): `request.create` records a call (its number `TL-000001`,
  the customer found by the phone, the caller's address and device, the program's triage, when a
  visit suits); the queue orders the open calls by domain-sla's priority over the program's rules
  (setting `request.priorityRules`, installed once per condition when a file opens), one point an
  hour waited, at most 48, a grade by hand with its reason (`request.priority.override`), kept in
  `service_request_priority` and scored again hourly (job `request.refresh`). A call is called
  back (`request.callback.add`), waits for an appointment (`request.awaitAppointment`), is lost
  with its reason (`request.markLost`) or becomes a service slip (`request.convert`: the caller
  made a customer when none is known, the device and the complaint, the call its origin, a field
  job planned for a technician). `request.queue`, `request.get`, `request.priority.explain`,
  `request.triage`; the record `request.request` (`REQUEST`).
- The call dialog's triage is a setting (`request.triage`: choices as chips, flags as boxes, a
  warning said while an answer holds); the engine's is "Aciliyet" (Normal, Bugün, Acil; Acil 80,
  Bugün 50 points).
- **Çağrılar** (menu `calls`, `CallsPage`): counted tabs Yeni, Geri aranacak, Randevu bekleyen,
  Tümü, the priority's order, "Yeni çağrı" (FormDialog), a call's page (`call`: its words, its
  priority explained; "Servis fişine çevir", Geri aranacak, Randevu bekliyor, Önceliği değiştir,
  Kaybedildi) and its help article.
- A schema step: `service_request.address` and `service_request.device`.
- **A device program's sample**: `workshopSampleScript` takes `devices` (a type code, a brand
  and a model each, serials `<serialPrefix>-1000` on) instead of the vehicles, with no meter, no
  kilometre plan and no tyre set, and the open `calls` of the day (with `request` on).
- Scenario S06 (the priority queue).

### Changed

- `vehicles` and `platePrefix` of `WorkshopSampleData` are optional (a device program has none).

## [11.1.0] - 2026-12-20

The migration chain of every program of the engine: the six domain packages of the request,
field, contract and sales modules join it in one minor, so the published programs' schema changes
once (engine document section 3.3).

### Added

- **The chain** migrates `@handijitcom/domain-billing-schedule` (after `treasury`),
  `@handijitcom/domain-case-file`, `@handijitcom/domain-opportunity`,
  `@handijitcom/domain-contract`, `@handijitcom/domain-sla` and `@handijitcom/domain-field-visit`
  (after `safekeeping`, before `commission`). They only add their own tables, empty until a module
  writes them; an older file gets them at its next start, and the data host copies the file
  before (`surum-<eski>-<yeni>-oncesi-<zaman>.db`: the file's version counts the chain's steps).
- Peers: `@handijitcom/domain-billing-schedule` ^1.0.1, `@handijitcom/domain-case-file` ^1.0.1,
  `@handijitcom/domain-contract` ^1.0.0, `@handijitcom/domain-field-visit` ^1.0.0,
  `@handijitcom/domain-opportunity` ^1.0.0, `@handijitcom/domain-sla` ^1.0.0 and
  `@handijitcom/recurrence` ^1.0.0 (the contract's and the billing schedule's own peer).
- Scenario S12-çapraz: an oto servis file of 11.0 migrates forward with the new chain (copied
  first, only the six packages' empty tables added, every row kept), and one module set's backup
  restores whole in another, both ways.

## [11.0.0] - 2026-12-19

The license-key model (D43, owner, 19 Dec 2026): no trial, no subscription, no add-ons. A
program is licensed and writable, or read-only.

### Breaking

- Peers: `@handijitcom/app-kit` ^7.0.0, `@handijitcom/engine-kit` ^2.0.0,
  `@handijitcom/electron` ^2.0.0, `@handijitcom/license` ^1.0.0 (instead of
  `@handijitcom/subscription`), `@handijitcom/ui` ^4.11.2,
  `@handijitcom/domain-communication` ^2.0.0 (nothing is sent),
  `@handijitcom/domain-reminder` ^2.0.0, `@handijitcom/domain-customer-approval` ^2.0.0,
  `@handijitcom/domain-commercial-document` ^2.0.0, `@handijitcom/domain-treasury` ^2.0.0,
  `@handijitcom/domain-product` ^3.0.0, `@handijitcom/domain-stock` ^2.0.1. The other floors rise
  to the releases that accept these peers: access ^1.3.4, data ^2.4.1, doc-template ^1.3.4,
  domain-asset ^1.2.4, domain-attachment ^1.3.4, domain-commission ^1.3.4, domain-custom-field
  ^1.3.4, domain-employee ^1.4.3, domain-party ^1.5.4, domain-safekeeping ^1.0.2,
  domain-scheduling ^1.1.1, domain-vehicle ^1.2.4, report ^1.3.5.
- **`serviceProgramOptions({ modules, setup, timeZone })`** gives `channels`, `writeChannels`,
  `jobs`, `backupAttachments`, `extension` and `setup`; `trial` and the `sector` option are gone.
  The program passes its `license` to `startProgram`. `MAIN_WRITE_CHANNELS` moved to
  `…/main`'s service program (same export).
- The extension handlers' `guard.check(channel)` is synchronous (app-kit 7's program guard); a
  refused main write answers the license's `READ_ONLY`.
- `recall.scan` answers `{ added }`: a row is listed once and never changed by a later scan.

### Changed

- **Ayarlar > Lisans** (app-kit's `LicenseSettingsSection`) replaces Ayarlar > Abonelik.
- Örnek veri says "örnekler tek adımda silinir" (no trial limit to speak of).
- `styles.css` imports `@handijitcom/license/styles.css` instead of the subscription's.
- The host shell starts on `createLocalLicense`.

### Removed

- The trial: `SERVICE_TRIAL_COUNTERS`, `SERVICE_TRIAL_COUNTS`, `serviceTrialRules`, the channel
  `core.trial.usage`, `ServiceSector.trialCounters`, the refusal codes `NOT_ENTITLED` and
  `LIMIT_REACHED`.
- The message add-on: `ServiceAddons` and `createServiceDataHost`'s `addons`, the operations
  `messaging.send`, `messaging.outbox.list`, `messaging.outbox.cancel` and
  `recall.campaign.wizard`, the permission `service.messaging.send`, the recall audience
  `service_recall`, the text `addonOff`, `recallNoConsent`, `recallNobody` and `recallAudience`.
  A trigger always opens a "Müşteriye bilgi ver" task.
- The message consent: an account's `message_consent`, a recall row's `consent` (field, column,
  filter, the call list's "İleti izni" column), the status `excluded_no_consent` and the recall
  row's `campaign_id`, removed from the first schema step itself (no installed database yet).
- A message template's "Ticari ileti" (`commercial`): a template is a ready text, nothing is
  sent; the "Hatırlatma dönüşümü" report is no longer found by "kampanya".
- `…/testing`: `testLicense` (and `TestLicense`, `TestLicenseOptions`, `TestLicenseRecord`),
  `createFakeMessageAddon`, `FakeMessageAddon`, `TestWorldOptions.addons`, `restart`'s add-ons.

## [10.2.0] - 2026-12-19

### Changed

- **Every money of a line says its VAT (owner, 18 Dec 2026).** A Hizmet's price is with VAT
  ("2.400,00 TL (KDV dahil)"), a line's without: Kalem ekle's "İşçilik ücreti (KDV hariç, TL)"
  and "Birim fiyat (KDV hariç, TL)" show the amount with VAT under the price ("KDV dahil
  2.400,00 TL"), and the work order's line list says "Tutar (KDV hariç)".
- **Whole numbers are grouped** ("48.250", as "84.250 km" elsewhere): Kilometre in Araç kabul,
  Her (ay) / Her (km) of a vehicle's maintenance, Adet (labels, storage), Süre (saat) of a
  service and of İş planla are ui's `ScaledInput` at scale 0 through `WholeNumberInput` (plain while
  typed). A code (Onay kodu) stays as typed. qa 3.9 `format.ungrouped-number` checks it.

## [10.1.2] - 2026-12-18

### Fixed

- A record dialog names its preset references on open (Bakımı gelenler › Randevu ver's usta,
  customer and vehicle) through app-kit 6.0.1's `refLabels`: never the id, not even for a moment.

### Changed

- `@handijitcom/app-kit` ^6.0.1.

## [10.1.1] - 2026-12-18

### Fixed

- Yaklaşan periyodik işler (R10) shows a plan's kind by its name ("Periyodik bakım"), never its
  code (`periyodik_bakim`).

## [10.1.0] - 2026-12-18

### Added

- Hizmetler (O13, owner 18 Dec 2026): the `services` menu item, its list and page on
  domain-product 2.3's service card (price with VAT, kind of work, hours, parts; code
  `H-000001`), `catalog.service.list`/`.get`/`.save`/`.remove`. Kalem ekle's İşçilik searches it
  first: a picked service fills the labour line (every value editable on the line) and
  `workorder.line.addService` adds one part line per part (its sale price, the service's
  quantity, "Stoktan düş"); a part gone since is skipped and named, a short one named, the state
  unchanged; typed text with no match stays a free labour line. İşi planla offers the services'
  hours (`workorder.serviceHours`).

### Fixed

- "Parça bekliyor" stands visible in the work order's Kalemler tab beside "Kalem ekle" (the
  page's visible places are its two printouts, R4) and stays in "Diğer işlemler".
- The maintenance card prints the vehicle's last maintenance job when its plan was made after
  it (a sample's, an older file's): its day, kilometres, work and oil; "Son bakım –" before the
  first (`@handijitcom/barcode` ^2.0.1).
- The vehicle intake label's and the maintenance card's previews are named after them.
- Bakımı gelenler keeps each plate, phone and row's buttons on one line.
- Randevu ver (Bakımı gelenler, the first usta offered) and Yeni randevu (Atölye) ask for the
  usta: an appointment without one was refused.

## [10.0.0] - 2026-12-18

The owner's brief of 18 Dec 2026 (O1–O12; program-docs `ux/oto-servis.md` §1.5–§1.10).

### Added

- Bakımı gelenler (O11): the `maintenance` menu item and screen; `maintenance.plans.ensure`,
  `maintenance.due`, `maintenance.called`, `maintenance.postpone`, `maintenance.booked`,
  `maintenance.interval.get`/`.save` and `maintenance.card.render` on the recall module. Each
  vehicle's plan (domain-asset, default from `asset.planDefaults`), due by day or by the
  kilometres its readings estimate, listed within `maintenance.dueWithinDays` (30); a job of a
  `maintenance.workTypes` type delivered or closed completes the plan. The vehicle page shows and
  changes the interval and prints "Bakım kartı yazdır"; a delivered maintenance job offers it.
- The approved label designs (O12) through `@handijitcom/barcode` 2: the vehicle intake label
  (`label` of kind `workOrder`, 60×40), the part (50×30) and shelf (100×50) labels and the
  maintenance card (100×50), fonts embedded; `registry.labelDocuments` for a designed label kind.
- `attachments:photos` (main): the intake's drop zone photos (app-kit 6 `PhotoDropZone`), each
  with its tag as its angle (S5, O3).
- Settings `intake.complaintCategories` (O2), `maintenance.dueWithinDays`,
  `maintenance.workTypes` (O11); `intake.angles` holds Ön, Arka, Sol, Sağ, İç, Hasar.
- A new part's stock code is made (`P-000124`) and never changes (O5).
- Migration step 4: Hizmet lines become İşçilik (O8); signature images and answers and the intake
  forms' answers are removed (soft) and intake forms set passive (O2, O3);
  `service_recall.postponed_until` (O11).

### Changed (breaking)

- No signature anywhere (O3): `intake.signature.capture`, main's `intake:signature` and the
  signature texts are gone; the work order, intake and delivery printouts carry no signature box.
- The intake asks for the work type, the kilometres, the complaint's category and the complaint
  only (O2): `intake.finish` takes no `form`; the intake slip prints no form answers.
- Kalem ekle offers İşçilik (işçilik ücreti, usta, yapılan işler; one job) and Parça only (O8).
- A short part never moves the work order (O10): `start` no longer goes on to `await_parts`
  and a goods receipt no longer resumes; "Parça bekliyor" is the user's and "Parça geldi,
  devam" the waiting order's next step.
- Parça ve stok lists parts and its new part form has no kind and no code (O5); `parts.label.render`
  takes no `size` and no `whole` (one shelf label a shelf).
- İşi planla works in whole hours, the workshop calendar in hour slots (O6).
- Müşteriye onaya gönder has no "Nasıl soruldu" (O7).
- The sample makes no prim rule and no labour or service card (O9, O8).
- Peers: `@handijitcom/app-kit` ^6.0.0, `@handijitcom/ui` ^4.9.0, `@handijitcom/electron`
  ^1.12.0, `@handijitcom/subscription` ^2.4.0, `@handijitcom/barcode` ^2.0.0 and the peer-widened
  domain packages.

## [9.0.0] - 2026-12-16

### Changed (breaking)

- Peers `@handijitcom/subscription` ^2.0.0 and `@handijitcom/app-kit` ^5.0.0 (D41: the trial
  starts with a handijit account; Eklentiler is a main menu item the frame adds).
- Every `@handijitcom` peer and development range starts at the version the tests ran on
  (the peer-widened domain packages, `@handijitcom/electron` ^1.9.0).
- `testLicense().subscription.isLocal`: the host's test license runs without an account, as a
  local build's does (subscription 2's `sign-in-required` would hold it back otherwise).

## [8.4.1] - 2026-12-16

### Fixed

- The logo fits its box on A4 too: document-theme ^1.6.1 (a wide logo printed 120 mm wide under
  1.6.0); a guard test holds its logo rule after the sheet's image rule. app-kit ^4.5.1 (the logo
  field's spacing in Ayarlar › Firma).

## [8.4.0] - 2026-12-16

### Breaking

- The page channels `shell.company.logo.*` are removed; the logo is read and saved over
  engine-kit's shared `core.company.logo` / `core.company.logo.save`.
- An unchecked "Stoktan düş" part line now counts its average stock cost in every cost and
  profit figure (it counted nothing), so margins change.
- By semver these make a major; 8.4.0 is not republished (no released program used the removed
  channels). Later changes like these get a major.

### Added

- Ayarlar › Firma has app-kit's `CompanyLogoSettings` (ORTAK D30): the company's logo, printed
  only. Every printout but a label heads with it on the letterhead, which document-theme 1.6
  fits to A4, A5 and the 80 mm roll whatever the logo's shape (tested with a wide and a tall
  logo).
- Page channels `core.company.logo` (read) and `core.company.logo.save` (a write, Ayarlar's key):
  engine-kit's `COMPANY_CHANNELS.logo` and `.saveLogo`, which main's guard now lets through.

### Changed

- An unchecked "Stoktan düş" part line costs what its issue would have (the owner, 16 Dec 2026):
  domain-work-order ^1.4.0 records the part's average stock cost when the order becomes "Hazır",
  so R16 "İş emri kârlılığı" and `workorder.profitability` give it the same cost and margin as a
  checked line of the same part. Nothing on a screen or a printout shows it.
- The workshop sample keeps tyre sets only in a program with `safekeeping`
  (`WorkshopSampleData.tyres` is optional): a program without the tyre hotel loads its sample
  without them.
- The letterhead's logo comes from engine-kit's `companyLogoUrl`.

### Removed

- The engine's own logo channels `shell.company.logo.get` and `shell.company.logo.save`: the
  shared `core.company.logo` channels replace them (no screen called them).

## [8.3.0] - 2026-12-16

### Added

- `ServiceProgram` takes `tours` (app-kit's `GuidedTour<ServiceRoute>[]`, TASARIM §11) and hands
  them to `ProgramFrame`: Yardım lists them and the first start offers the general one. The tours'
  text lives in the program.

### Changed

- app-kit ^4.4.1, ui ^4.7.0, engine-kit ^1.10.0, data ^2.4.0, document-theme ^1.6.0.

## [8.2.1] - 2026-12-16

### Fixed

- The line dialog: a card picked from the list sets the line's kind (a service a service, labour
  labour, any other card a part). A part picked while "İşçilik" was selected became a labour line
  with no stock and no "Stoktan düş"; now one pick is enough.

## [8.2.0] - 2026-12-16

"Stoktan düş" on a part line (ux/oto-servis.md 1.4, the owner's decision of 16 Dec 2026).

### Added

- The line dialog ("Kalem ekle", "Kalemi düzenle") has the checkbox "Stoktan düş" on a part of a
  card that keeps stock, checked on a new line. Unchecked, the line's warehouse and "Nereden" are
  not shown. `workorder.line.add` and `workorder.line.update` take `deductStock`
  (domain-work-order 1.3's line flag; its schema step 2 turns every line from before on).
- Off, the line never touches the stock: no reservation, no issue on "Hazır", never in "Sipariş
  edilecekler" (`parts.toOrder.list`) nor a part wait, no "awaiting parts" or below-zero
  warning; an order or the stock options from it are refused `lineNotStocked`. Its amount counts
  in the total, the debt and the invoice as before. Nothing else shows the choice.

### Changed

- domain-work-order ^1.3.0.

## [8.1.1] - 2026-12-16

### Fixed

- The closing line of the invoice, delivery slip and work order printouts reads "Önceki borcunuz
  - Bu belge = Toplam borcunuz" (TASARIM §9); "Önceki bakiye" is gone.
- app-kit ^4.3.3 (Bugün's tiles in one row).

## [8.1.0] - 2026-12-16

The part page and the proforma (ux/oto-servis.md 1.2 "Proforma fatura" and 1.3, the owner's
decisions of 15 Dec 2026).

### Added

- **The part page** (`part` route, RecordPage): the part's name, part no and brand, "Stokta X
  adet" (amber below its critical level); "Stok girişi" its next step, "Parça etiketi yazdır"
  and "Raf etiketi yazdır" visible beside it, "Stok ayarları" and "Düzenle" under "Diğer
  işlemler"; the tabs Özet (part no, OEM and equivalent no, brand, unit, purchase and sale price,
  KDV, barcode, shelf, critical level, the supplier as a link), Stok (on hand, reserved for work
  orders, on order, available; on hand per shelf) and Hareketler (each movement's document a
  link: the work order, the goods receipt on its order's "Mal kabul" tab, the supplier of a
  return). A part's name opens it in the parts list, the stock movements, the work order's lines,
  the parts to order and the order and receipt dialogs (R5).
- **A supplier's order page** (`purchase-order` route): Özet (the supplier as a link, the days,
  the amount), Kalemler (each part a link, ordered and received) and Mal kabul (its goods
  receipts); "Teslim al" while goods are to come, "Siparişi yazdır" beside it. The parts list's
  Tedarikçi siparişleri rows open it.
- `parts.part.view`, `parts.part.movements`, `parts.part.settings` (the shelf, made when new, the
  critical level and the supplier: domain-stock's location and item policy in the main
  warehouse), `parts.stock.enter` (stock onto a shelf at the purchase price, the waiting lines
  reserving it) and `parts.label.render` (a part label of a size and count, a shelf label of the
  part or of every part on its shelf: `@handijitcom/barcode` 1.2's `partLabelDocument` and
  `shelfLabelDocument`; the engine keeps no copy of the templates). The page shows the document
  in the same preview (`Service.show`).
- The product record's `barcode`, `oem_code` and `equivalent_code` (the card's first of each);
  the parts list's "Stok" column (`catalog.product:list`'s `on_hand`); `workorder.line.list`'s
  `productId`; `parts.purchaseOrder.lines`' `product` per line and its `receipts`;
  `workorder.view.stockMovements`' `productId`.
- **Proforma yazdır** on the work order (visible beside its own printout, R4):
  `billing.proforma.fromWorkOrder` makes domain-commercial-document's `proforma` of the counted
  lines per payer, final at once (series `PRF`, valid 15 days); the same lines while it is valid
  print the same one again. It posts no debt (`unpostedTypes` holds `proforma` too). The
  `proforma` output (A4): the customer, the vehicle, the lines, the totals with KDV, the validity
  day and "Bu belge fatura değildir". `billing.proforma.list` lists them on the Fatura ve
  tahsilat tab.
- The sample: every part on a shelf (ten to a shelf) with its supplier, critical level (every
  ninth below it), barcode and OEM no.

### Changed

- A goods receipt puts the goods onto the part's shelf (its default location).
- The work order's visible prints are its own and "Proforma yazdır"; "Öncesi ve sonrası yazdır"
  is under "Diğer işlemler".
- The brand's account field reads "Güvence işlerini ödeyen firma" (no "cari": every customer is
  one, ux/oto-servis.md 1.2).
- Requires @handijitcom/barcode ^1.2.0 (a peer).

## [8.0.0] - 2026-12-16

The customer account (cari; the owner's decision of 15 Dec 2026, ORTAK §17, D40, UX.md items
7–8, ux/oto-servis.md §1.2, engine document billing rule C4, section 3.4 invariant 10, S35, K22).

### Breaking

- **A work order's lines are the debt, never the invoice.** Every counted line (not rejected, not
  deferred; a deferred line once it is done) is the payer's debt from the moment it is added,
  the vehicle still in the workshop: one domain-party movement per work order and payer
  (`ledger.setSourceDebt`, source `workorder.work_order`, its incl. VAT payable in the payer
  split), set again inside every write that changes it (a line added, changed or removed, an
  approval answered, the coverage or the customer changed, a cancel, a removed order). A sales
  invoice posts nothing to the ledger (domain-commercial-document 1.4's `unpostedTypes`): its
  `open_amount` is what is unpaid of its work orders' debts on its account.
- **`billing.payment.collect`** takes `account`, `workOrder` or `invoice` and collects through
  domain-party's `collect` with `allocate: "oldest"`: the oldest open debt first, a part as well,
  Nakit to the till, Kart to the POS, Havale to the single Banka account. A collection's receipt
  says what it was for in its description; the treasury movement names no invoice any more.
- **`billing.deposit.apply` is gone**: a deposit closes the customer's oldest open debt at once
  (`billing.deposit.list`'s `open` is what it has not closed).
- **`intake.delivery.find`** answers `due` (the customer's unpaid debt of the order) and
  `dueOn` (its payment day), no longer `invoiced`; `intake.delivery.complete`'s `payment` has no
  `invoice` (it collects on the work order) and takes `dueOn` ("Veresiye bırak").
- The report R26 (Kapora ve kalan tahsilat) reads the work order's debt: "Kalan tahsilat" is
  what is unpaid of it.
- The account record's `balance` is "Borç" (was "Bakiye"); the text `notDeposit` is gone and
  `collectAccount` names the work order too.
- Requires @handijitcom/domain-party ^1.5.0 and @handijitcom/domain-commercial-document ^1.4.0.

### Added

- `billing.account.state` (Güncel borç: the balance, its payment day and overdue days, the open
  debt of the work in the workshop and of the delivered, the devir still open),
  `billing.statement` (the devir carried in, every work order, collection and devir with what is
  owed after it, each issued invoice as a row of no amount), `billing.debtors` (Borçlular: the
  overdue first), `billing.receivables` (Bugün's "Ödenmemiş alacaklar" and the overdue) and
  `billing.due.set` (the payment day of a work order's unpaid part).
- The `account-statement` output ("Hesap dökümü", A4 and Excel) for a date range; the "Kalan
  borç" column in words (borçlu, alacaklı, —).
- The invoice, the delivery slip and the work order printout end with "Önceki bakiye + Bu belge
  = Toplam borcunuz" (`ACCOUNT_LINE`).
- The account's `opening_balance` ("Önceki borcu"): a new customer's or the import's devir
  (`ledger.setOpeningBalance`), kept on its first day when changed, taken off at 0.
- A migration at the first start of a file from before 8.0 (`billing.debtsPosted`, once): an
  issued invoice's ledger movement is taken back, every work order that is not cancelled posts
  its debts and each account is settled oldest first.
- The screens (UX.md item 8): the customer page is the cari kart (its state "X TL borçlu", red
  when overdue, else amber, "X TL alacaklı" or "Hesabı kapalı"; Güncel borç with "Atölyede devam
  eden işler" and "Teslim edilmiş"; "Tahsil et" while it owes, else the intake; the tabs Özet,
  Araçlar, İşler, Hesap with app-kit's `StatementTable`, each row its document, "Hesap dökümünü
  yazdır" and Excel). Müşteriler > Borçlular. The work order's customer side card
  (`CustomerSideCard`: the customer, the phone, Güncel borç, "Müşteriye git", the vehicle,
  "Tahsil et"). "Tahsil et" is app-kit's `CollectDialog` everywhere. The delivery asks "Bu işin
  X TL'si ödenmedi." with "Şimdi tahsil et" or "Veresiye bırak" (a required "Ödeme tarihi").
  Bugün's "Ödenmemiş alacaklar" tile (the customers who owe; red with the overdue count when a
  payment day has passed; it opens Borçlular); no reminders. "Önceki borcu" on a new customer.
- The sample: a devir, the jobs in the workshop owed, one delivered job left on credit (now
  overdue) and one paid in half.

### Changed

- The work order's next step after its invoice is "Teslim et" (the delivery asks for what is
  unpaid); a done job is handed over before its invoice too ("Teslim et" under "Diğer
  işlemler") and "Tahsil et" stands there while the customer owes.
- No "Bakiye" on a customer's screen: the list's column is "Borç" ("X TL borçlu", "X TL
  alacaklı", "—"); the customer's "Bu ayın dökümü" is "Bu ayın servis dökümü" (the period
  report), apart from the Hesap dökümü.

## [7.3.1] - 2026-12-15

### Fixed

- Requires @handijitcom/app-kit ^4.3.2: a Bugün row's line (the vehicle and customer links and
  the phone and amount) carries its full text as its tooltip when it is cut, with " · " between
  the links and the rest.
- The staff statement's name is "Hesap dökümü" (the owner's cari words; it was "Personel hesap
  dökümü"), as the document preview and the printer list it.

## [7.3.0] - 2026-12-15

### Added

- Bugün's waiting work names its vehicle and customer as links (R5, app-kit 4.3.1's `nextUp`
  `references`): the row's title is the work order's number and opens it; the line after the
  links has the phone and the amount.

### Changed

- Requires @handijitcom/app-kit ^4.3.1 and @handijitcom/ui ^4.5.2 (the calendar drops a moved job
  into the column under the pointer and saves it once the move has rested).
- A person's account shows no signed amount: a movement's "Tutar" is its size (the movement says
  owed or paid, "kalanı değiştirmez" is in its description, the running "Kalan alacak" its
  effect). Columns that may hold words ("X TL borç", "X TL borçlu", "—", "–" for no price or
  salary) are numeric columns, not money columns. The summary strip is "Ayın özeti", the staff
  statement's section "Hareketler" and the help says "hesaplama" for gross-to-net.
- The vehicle's Özet shows its plate again (qa 3.3.1 no longer reads the page's own title as a
  reference).

## [7.2.0] - 2026-12-15

### Changed

- Requires @handijitcom/app-kit ^4.3.0.
- A record's crumb opens the list it names (app-kit 4.2's `RecordPage` `back`), never the
  screen before: an invoice's "Faturalar" opens Kasa ve faturalar > Faturalar, a customer's
  "Müşteriler" the customers, a vehicle's "Araçlar" the vehicles, a work order's "İş emirleri"
  the work orders and a report's "Raporlar" the reports. With every reference a link (7.1) a
  record opens from anywhere, and "back" landed on the screen it was opened from.
- A customer's balance reads "X TL borçlu", "X TL alacaklı" or "—" (app-kit 4.3's
  `formatBalance`) under "Kalan borç" in the customers' list, the customer's header line and
  Özet; there is no bare "Bakiye".

## [7.1.0] - 2026-12-15

The owner's R5 (TASARIM §6, 15 Dec 2026): every reference is a link.

### Added

- A customer's name, a vehicle (plate), a document number and a staff name shown on a screen open
  that record's page (ui's `RecordLink`; a read-only value's `onOpen`); a table row still opens its
  own record and a record's own page keeps its name as plain text. The work order's Özet (Müşteri,
  the vehicle), the invoice's Özet (Müşteri and a new İş emri value), the intake's summary, the
  vehicle's Özet (Müşteri; its "Müşteriyi aç" button is gone and the plate, the page's title, is
  no longer repeated in it), the lists (work orders: the vehicle and the customer; deferred lines:
  the work order; invoices and collections: the customer; vehicles: the customer; a customer's
  work orders: the vehicle; stock movements' Belge, the lines to order: the work order; supplier
  orders: the supplier's account page) and Personel (a person's Prim: the work order; Ayın primini
  hesapla: the usta and each work order).
- The reads hand the ids they name: `workorder.head`'s `customer.id`,
  `workorder.view.collections`' `customerId`, `workorder.view.stockMovements`' `workOrderId` and
  the prim's work orders' `workOrderId` (`personnel.commission`, `commission.month`).

### Changed

- Requires @handijitcom/ui ^4.5.1 (`RecordLink`, `ReadOnlyValue onOpen`) and
  @handijitcom/app-kit ^4.1.1.
- Masraf ekle: the expense type follows who paid until it is chosen ("Personel kendi cebinden"
  is an İş masrafı, "İşletme" a Yemek), so an usta's own job expense is two choices fewer (G11).
- The sample's prim: the month before last approved (still owed), last month computed and
  waiting for its approval, so Ayın primini hesapla has a month to approve.

- The work order's header line no longer repeats the customer's name and phone (they are Özet's
  links); Personel's hints say "kişinin sayfası" and "kaydı"; Kasa ve faturalar > Kasa ve banka
  names its column "Kasa / banka" and shows one signed "Tutar" (in plus, out minus) instead of
  Giren and Çıkan with empty cells.

### Fixed

- Atölye > Takvim loads the plan of every day it shows (a week, a month), not only the chosen
  day: a job moved to the next day in the week view stays in view (G9).

## [7.0.0] - 2026-12-15

The owner's decisions of 15 Dec 2026: no feature switches, no menu limit, no lift, no
satisfaction call, no complaints, and Personel: each person's one account (tek hesap) with the
usta primi merged into it.

### Changed

- **Breaking:** Requires app-kit ^4.1.0 (no feature switches, no menu limit, the order rules),
  ui ^4.4.0, domain-employee ^1.4.0 (the staff ledger's adjustments, expense types and payment
  methods) and the packages' patches that accept app-kit 4: access ^1.3.1, doc-template ^1.3.1,
  report ^1.3.1, domain-asset ^1.2.1, domain-attachment ^1.3.1, domain-commercial-document
  ^1.3.1, domain-commission ^1.3.1, domain-communication ^1.3.1, domain-custom-field ^1.3.1,
  domain-party ^1.4.1, domain-reminder ^1.4.1, domain-treasury ^1.2.1, domain-vehicle ^1.2.1.
- **Breaking:** a program has a module or it does not; the user switches nothing. The profile's
  `features` and `featureOf` are replaced by `modules: readonly ServiceModuleId[]`
  (`"safekeeping"`, `"commission"`, `"personnel"`), fixed at build time; the screens ask the kit's
  `has(module)` (`hasModule(profile, module)` outside them). A module the profile leaves out has
  no screens, tabs, menu items or reports. `ServiceFeature`, `defaultFeaturesOf`, the kit's
  `isOn`, `features` and `setFeature`, `serviceProgramOptions({ profile })` and Ayarlar >
  Özellikler are gone.
- **Breaking:** the menu has no limit (`MENU_LIMIT` is gone; app-kit's sidebar scrolls its
  items). `defineServiceProgram` still keeps Bugün first, Raporlar last and no item twice, and
  now refuses an unknown or repeated module, a module without the module it needs (`commission`
  needs `personnel`: the prim is Personel's), a module's menu item without its module (`storage`
  needs `safekeeping`, `staff` needs `personnel`) and a reserved route that has no screen yet
  (`calls`, `storage`, `shipments`).
- **Breaking:** the plan and the workshop calendar book staff only. The resource record
  (`planning.resource`) is an usta, a staff member's place in the plan: its `kind` field and
  `RESOURCE_KIND_OPTIONS` are gone and `employee` is required. `planning.suggestResource` answers
  `{ technicians }` (no `lifts`), `planning.board` takes no `kind`, the Planla dialog asks only the
  usta and when, R05 is the ustas' workload, and the sample has no lifts.
- **Breaking:** Ayarlar has no "Personel ve lift / usta" section; the staff are the main-menu
  page Personel (below). The staff card (`staff.employee`) has the day of joining (`hired_on`,
  the salary is owed from its month); its labels are "Görev" and "Çalışıyor".
- **Breaking:** the usta primi is Personel's. Approving a period (`commission.period.approve`)
  locks it and, with `personnel`, posts each person's payable to their account as a `commission`
  entry of the period's last day (source `commission.statement`, `<period>:<staff>`; never
  posted twice, read-only on the screen). The routes `commission` and `commission-period`, the
  period list and page and Raporlar's "Usta primi" are gone; R24 is "Usta performansı" (planning,
  no prim column). Prim kuralları are in Ayarlar.
- Billing's till and bank helper (`moneyAccount`) is the one both collections and Personel use;
  the single "Banka" account may go below zero (the program sees only the transfers it books),
  and an existing one is let do so at its next use. Kasa ve faturalar has a "Kasa ve banka" tab
  (`billing.movements`: every movement of the tills and the bank, the staff's among them) and
  the cash close shows "Personele ödenen ve masraflar".
- The sample: the collections take turns of card, transfer and cash; the four ustas join with
  their monthly net salaries, each past month an advance and a meal in cash and the salaries by
  transfer at its end, last month's prim approved, this month an advance and an own job expense.
  `SampleContext.has(module)` tells a script the modules the program has.
- The owner's order rules (TASARIM §6 R1–R4, 15 Dec 2026). Requires @handijitcom/ui ^4.4.0 and
  @handijitcom/app-kit ^4.1.0. The work order's Kalemler is one `TableCard` (Kalem ekle, the
  table, the totals; the tab's `frame: "cards"`); Müşteri onayı and a vehicle's kept sets are a
  table with its buttons in one `TableCard`, Fotoğraflar a `ContentCard` with "Fotoğraf ekle" in
  its head. Ayarlar's tables are `TableCard`s with their add button ("İş türü ekle"), and a new
  section "Prim kuralları" (with the commission module) lists the prim rules with "Prim kuralı
  ekle". İçe aktarma's chooser is in a card. Müşteriler draws no tab strip for a profile of one
  tab. Every print action keeps "yazdır" in its label or the id `print`, so it stands visible
  (R4).

### Added

- Personel (`personnel`, program-docs `ux/oto-servis.md` 1.1), each person's one account over
  domain-employee's ledger: the monthly net salary (accrued month by month from the month of
  joining), the approved usta primi, the person's own job expenses and signed corrections
  (Düzelt: a prorated month, an opening balance) owed; advances, partial and salary payments
  paid; the business's staff costs (meals, travel, SGK primi …) beside it, never changing what is
  owed. Payments and the business's expenses go out of the till (Nakit, in its open session) or
  the single "Banka" account (Havale) as a domain-treasury `expense` movement in the category
  "Personel" whose id the entry keeps; removing such an entry reverses its movement with a
  counter-movement; an entry is never edited in place. Operations: `personnel.summary`,
  `.person`, `.ledger`, `.commission`, `.staff.create`, `.pay.set`, `.pay.remove`,
  `.payment.record`, `.expense.record`, `.adjust`, `.entry.remove` (permissions
  `service.personnel.read` / `.write`); `commission.month` reads a month's prim with its work
  orders; the output `staff-statement` (Personel hesap dökümü, `STAFF_STATEMENT_TEMPLATE`); R40
  "Personel maliyeti" (per month and person: salary, prim, expenses, corrections, payments and
  the cost). The words are `STAFF_ENTRY_LABELS` and the `STAFF_*_OPTIONS`.
- Screens: Personel (`ListPage`, route `staff`: Çalışanlar / Ayrılanlar, the month in the header,
  Ödeme yap; ⋯ Masraf ekle, Ayın primini hesapla, Yeni personel), a person (`RecordPage`, route
  `person`: the month's Hak edilen / Ödenen / Kalan alacak or Personelin borcu; Hesap with the
  running remaining and a month filter, Prim with each work order, Bilgiler with the card, the
  salaries and the usta in the calendar; Ödeme yap next, Hesap dökümü yazdır beside it; ⋯ Masraf
  ekle, Düzelt, Maaşı değiştir), the dialogs Ödeme yap, Masraf ekle, Düzelt, Yeni personel and
  Maaşı değiştir, and Ayın primini hesapla (`Wizard`, route `commission-month`: the month, each
  person's prim with its work orders, the approval). Bugün's start list asks for the ustas; help
  has Personel and the month's prim.

### Removed

- **Breaking:** the satisfaction call and score: `feedback.scheduleCall` (the delivery's task and
  the nightly job), `feedback.score.record`, the `feedback_score` message, the settings
  `feedback.callAfterDays` and `feedback.lowScore` and the task kind `feedback.call`.
- **Breaking:** the complaints, the whole `feedback` module: `COMPLAINT`,
  `COMPLAINT_SOURCE_OPTIONS`, the `feedback.complaint.*` channels, the `service.feedback.*`
  permissions, the menu's "Şikâyetler", the Bugün tile "Açık şikâyetler", R18, the task kind
  `feedback.complaint` with its result-note rule (`NOTE_REQUIRED_TASK_KINDS`, the only kind it
  had), the `complaint*` terms and texts, the customer tab id `"complaints"` and the sample's
  complaint. R08 is "Tekrarlayan arızalar", the repeat work orders only. The work order's own
  "Şikâyet" (the customer's stated problem at intake) stays.
- **Breaking:** `commission.period.markPaid` and the "Ödendi olarak işaretle" step: a period is
  done when it is approved, its prim paid through Personel. `MENU_WITHOUT_SCREEN` no longer holds
  `staff`. The registry's `tasks.complete` (only the complaint's task used it).

### Migration

- The `service` module's second step (the 1.0.0 step stays frozen): the lift, team and vehicle
  resources leave every plan entry and appointment, their holdings are dropped and they are
  deleted; the open satisfaction call tasks are cancelled; a complaint opened by a low score
  counts as a call's; the two call settings are deleted. No table is dropped.
- The `service` module's third step: the complaints' open tasks (`feedback.complaint`) are
  cancelled. `service_complaint` and its rows are kept, retired: nothing reads or writes it.

## [6.0.2] - 2026-12-15

### Fixed

- Choosing a section in Ayarlar drew the page anew (it was keyed by the section), so the pane
  lost its scroll to the chosen card and unsaved fields were dropped; "Abone ol" marked Abonelik
  but showed Firma. The page is kept; app-kit 3.1.3 also opens a page on its section's card.

## [6.0.1] - 2026-12-15

### Fixed

- Bugün > "Parçası gelen" opens İş emirleri > Parçası gelen (the work orders a part arrived for,
  `workorder.view.list({ partsArrived })`, counted by `workorder.view.counts`); it opened a parts
  tab that does not exist.
- İş emirleri's first tab is "İçeride", the tile's name; Bugün's "Tümü" opens the "Tümü" tab.
- The sidebar keeps Ayarlar marked on the İçe aktarma page.

## [6.0.0] - 2026-12-15

### Changed

- **Breaking:** app-kit ^3.1.2 (the program's React from `@handijitcom/app-kit/program-react`),
  ui ^4.3.2, engine-kit ^1.9.0, and the packages that accept app-kit 3 (access ^1.3.0,
  report ^1.3.0, the domains' new minors). A program passes its profile to `serviceProgramOptions`.
- The first start is app-kit's `ProgramFrame({ firstRun })`, once per installation; a file
  already started or with accounts of its own (a restored backup) finishes it at once.

### Fixed

- Switching one optional feature on in a new company no longer switches off those on by
  default (Lastik oteli): `serviceProgramOptions({ profile })` hands the profile's default
  features to `startProgram({ defaultFeatures })`, main's one list; `ProgramFrame` no longer
  gets them.
- "Abone ol" opens Ayarlar > Abonelik (app-kit's `SubscriptionSettings`: the state, the plans
  with their prices, the purchase and the renewal); it opened the company's form before.

## [5.1.0] - 2026-12-15

### Added

- Parça ve stok > Stok hareketleri: every movement with its part, warehouse, in or out, quantity
  and document (`workorder.view.stockMovements`).
- A part line of a stocked card chooses its warehouse (what each holds) and, for a serial-tracked
  part, its serial number in the line's dialog; a lot's source or what is missing is said.
- Usta primi (the commission feature, from Raporlar when it is on): the periods computed from the
  work orders, approved and marked paid, each technician's jobs, base and payable amount, the
  statement printed (`commission-statement`), and the rules.
- Requires ui ^4.3.1 and app-kit ^2.4.2.

### Fixed

- Kalemi sil asks before it removes a line from the work order.
- A commission period computed without a name is named in Turkish ("Aralık 2026" for a whole
  month, "01.12.2026 – 15.12.2026" otherwise), not by its ISO days.

## [5.0.1] - 2026-12-15

### Fixed

- The previews: two documents on different papers (a receipt and its label) show one after the
  other; the intake prints on demand from its summary (Kabul fişini yazdır, Etiketi yazdır); the
  cash close offers its report from its notice; a handed-back tyre set prints its delivery slip
  again from its row. Requires app-kit ^2.4.1 and electron ^1.7.0 (the preview's own scheme).
- Ayarlar > İçe aktarma opens the import on a page of its own (one primary per view).

## [5.0.0] - 2026-12-15

### Changed (breaking)

- Printouts go through app-kit's document channel: a screen's "yazdır" opens app-kit's
  `DocumentPreview` (1040, Yazdır, PDF kaydet, Kapat) on the document main renders with its
  photos (`outputs:render`, one record or several merged; a roll without a fixed height). The
  engine's own printing is gone: `outputs:print`, `outputs:pdf`, `outputs:merge`,
  `outputs:printers` and the `PrintPort`, `PrintJob` types are removed; `outputs:excel` stays.

## [4.0.0] - 2026-12-15

### Changed (breaking)

- Peers `@handijitcom/ui` `^4.3.0` and `@handijitcom/app-kit` `^2.3.0` (the approved canvas: the
  status roles, the top bar the page fills, the full sidebar), with the packages that accept them
  (`subscription` ^1.4.0, `electron` ^1.6.2, `program-identity` ^2.0.2, the domain packages'
  new minors).

### Fixed

- The workshop board's empty stage says "Bu aşamada iş yok"; the work orders' tabs show no count
  while they load.

## [3.0.1] - 2026-12-15

### Fixed

- The oto servis task tests: a line's part or service field is named (its search is reachable),
  its VAT starts at 20; the customer's answer is recorded in the customer's name; a photo that
  was not chosen is said; the slips an intake, a delivery or a stored tyre set print are said in
  one sentence; "Kredi kartı", not "Kart".

## [3.0.0] - 2026-12-15

### Changed (breaking)

- The screens are app-kit's page templates (STANDART_PLANI S5): `ServiceProgram` mounts
  app-kit's `ProgramFrame` with the program's profile (`defineServiceProgram`: at most eight
  work items, Bugün first and Raporlar last, the intake's words, the optional features of
  Ayarlar > Özellikler) and the screens on `HomePage`, `ListPage`, `RecordPage` with its one next
  step, `Wizard` (the intake, the cash close), `ReportsList`, `SettingsPage` and `BackupSettings`.
  Forms are `FormDialog` (480 / 640) and app-kit's `RecordFormDialog`. Every hand-made screen
  (`ServiceShell`, `WorkOrderEditor`, `Intake`, `Approvals`, …) is removed.
- Main is app-kit's `startProgram`: `serviceProgramOptions` gives the engine's part (channels,
  trial, jobs, the attachments in the backup, the `extension` of printing, attachments and
  files, the sector's install). `startServiceProgram`, `createServiceHandlers`,
  `createServiceGuard` and `createServiceBackup` are removed; the `/preload` entry's
  `exposeServiceProgramBridge()` is app-kit's bridge with the engine's channels.
- The engine's own words are the general ones a user knows: Müşteri (not Hesap), Cihaz (not
  Nesne), Usta (not Kaynak), Adres (not Lokasyon), Çağrı (not Talep), Rafta bekleyen (not
  Emanet); the coverage is "Ödeme şekli" (Ücretli, Sigortalı, Filo, Garantili, Sözleşmeli). A
  report names no code ("R10 ·") and takes the sector's words for the staff and the shelf.
- A labour line is counted in hours: its unit is GİB's `HUR` (the owner's decision, 15 Dec
  2026). Requires tr-codes ^1.1.0.

### Added

- `workorder.view.list`, `workorder.view.counts`, `workorder.view.objects`,
  `workorder.view.collections`: the lists the pages draw, each row with the names people read
  and one search over the number, the plate or code, the customer and the phone.
- `shell.company.save` makes the company in a new file (a program started by `startProgram`).
- The kept items list filters by object (an object's tyre sets).

### Fixed

- The oto servis QA pilot's 113 findings: the menu of 26 items is eight; one primary per view; a
  board card opens its work order; money as "1.234,56 TL"; no technical code on screen.

### Fixed

- The `@handijitcom/*` ranges start at the versions with the audit's fixes, so a program gets them:
  report 1.1.0 stayed in oto servis while the changelog required ^1.1.1 (audit N32). A test now
  holds every range's floor to the version the engine's tests ran on (the lock), the peer and
  development ranges alike, and to every "Requires" / "Needs" sentence of this changelog. Requires
  ui ^3.24.0, app-kit ^1.7.1, report ^1.1.3, engine-kit ^1.8.0, data ^2.3.0 and domain-attachment
  ^1.1.1.

### Changed

- Oto servis audit, round 2 (area B): the intake shows each question's normal answer, the one
  the form records, and a receipt prints "–" for a question left unanswered (N01); the sample's
  past keeps its moments (a work order's history, a tyre set's intake, a complaint, the
  satisfaction calls made, a few reminders due, six different deferred jobs; N05); a score
  closes the satisfaction call's task. Satisfaction and complaints on the record screen with a
  score dialog and a resolution tab (N07); uncollected goods on a page with a table (N08); a
  field's hint no longer pushes its neighbours (N09); an unknown plate is an information, not an
  error (N15); the same photo for another angle is said (N16); the delivery receipt lists the
  labour and its totals apart (N17); the search
  names a work order's object and customer (N23); one money format on the screens, "1.234,56 TL"
  (N24); the intake names the object and its owner (N28); domain-safekeeping's sentences in the
  sector's word (N30); the delivery shows the order, the object, the customer, the total and what
  is still owed before the handover, and what was printed (N31); the bar names the add-ons screen
  (N33); Settings has its page title (E33); the company's phone is kept and printed as read
  (E23); a vehicle's model year reads "2019" (N06); the work order list keeps its number,
  state and total at 1280 (AK4). Photos print whole in document-theme's photo block (requires document-theme ^1.3.0).

- Oto servis audit, round 2 (area A): every wave 1 printout prints or saves as a PDF from its
  record's screen (the invoice, the service report, the intake and delivery slips again, an
  account's period statement with Excel; a test holds each output to a screen caller, N02); the
  work order's "Teslim et" scans the label and asks who takes it through `intake.delivery.complete`
  (N03); the order draft lists only suppliers, searchable, and a drafted wait stays "Sipariş
  edilecek" until the order is issued (N04); the line form forgets the last technician (N10); the
  approval list names its request by order, place and day, the cash report its shift by its day
  (N11, requires domain-treasury ^1.0.1, which also prints the paid document on the 80 mm receipt,
  E30); each line's answer is chosen, none preset (N12); a request locked by a wrong code moves to
  the locked ones (N13); notices of the queue and the parts screens are the shell's (N14); the
  reports on app-kit's list and detail, no inner codes, the way back secondary (N18); reopening an
  invoiced order names its invoice (N19); a purchase order's Excel writes the unit as the printout
  does (N20); today's plan leaves delivered, closed and cancelled work and says each one's state
  (N22); reports name the object's identity and the object in the program's words (E25); the
  commission screen's periods in a table and the stage staff in a titled panel (E28); the
  purchase order panel reads itself again after a step, on its tab (app-kit's `revision`).

### Added

- `intake.delivery.find`: a work order by its number with its customer, object, total and what is still owed for it
  (its invoices' open amounts, the total before one is issued).

## [2.4.0] - 2026-12-15

Oto servis screen audit fixes (program-docs `denetim/oto-servis-2026-12-14.md`, rows E02–E37 and
P01). Additive; no schema change. Requires data ^2.3.0, domain-attachment ^1.1.1, app-kit ^1.5.0,
ui ^3.23.0, report ^1.1.1.

### Added

- Work order: send for approval (coded or not, channel, recipient; the code shown once and printed
  on the approval list); "Planla" with lift, technician and time; one add-line form with staff
  picker; pending, rejected and deferred amounts under the totals.
- Parts: order draft per supplier, issue, print and Excel, goods receipt; a line without stock
  opens its wait and moves the order to "Parça bekliyor" with a warning.
- Approval queue as list and detail with named lines; reissue of a locked or expired request.
- Intake: the type's form, visible labels, quick vehicle and customer registration, 4-angle photo
  grid; first-run choice (company name, sample data or empty); deferred work and import screens.
- Tyre hotel: slot occupancy grid, slot suggestion, scan-to-place, label-checked hand-back.
- Settings: backups with size and restore from the row.

### Changed

- Workshop board columns follow the sector's stage set; dashboard on the app-kit pattern.
- Plates, phones and dates are formatted everywhere (screens, reports, PDFs, Excel); sector terms
  in reports and documents; accusative terms for empty states, a missing term fails at start.
- Cash: payments go to the till's open session (opened at its balance when closed), card to POS
  and transfer to bank accounts; an opening count difference asks for a reason.
- Commission statement, invoice and receipt carry work order number and plate.
- Sample data spread over past days with invoices, stock and placed tyre sets; a sector may ship
  its own sample script and the generic one no longer collides with sector types.
- Errors shown to the user are Turkish and in the danger tone.

## [2.3.0] - 2026-12-14

The D35 logo in the program, and one stylesheet for the whole program. Additive; no schema
change.

### Added

- **`@handijitcom/engine-service-and-work-order/styles.css`**: the program's one stylesheet. It
  imports, in cascade order, ui's tokens, fonts, page baseline (`document.css`, ui 3.22) and
  components with `calendar.css` (the planning screens), then app-kit's (`styles.css`,
  `records.css`), report's, subscription's and electron's (the update gate). A program imports it
  and no other stylesheet. Until now a program listed the stylesheets itself and missed ui's
  calendar (the day plan and the appointments drew unstyled) and the page baseline (text outside
  a component's role fell back to the browser's serif). `__tests__/styles.test.ts` derives the
  set from the import graphs of the React entry and the update gate through the dependencies'
  `exports`, so a dependency that adds a stylesheet fails the tests until it is listed; the smoke
  test resolves every `@import` of the packed file. `sideEffects` is `["*.css"]`.

- `startServiceProgram`'s `identity.glyph`: the logo's pictogram (`@handijitcom/program-identity`'s
  `GlyphName`). Without it the page takes the pictogram of `product` in program-identity's
  registry (`oto-servis` → `car`).
- The shell's brand draws `<ProgramLogo>` at 22 px before the name (app-kit 1.3's `brand.logo`).
  The layout (`service:layout`, `ServiceLayout`) carries `product` and `glyph`.
- `@handijitcom/program-identity` ^1.2.0 is a peer dependency (optional, like ui: the page's
  entry draws the logo); `@handijitcom/app-kit` ^1.3.0, `@handijitcom/ui` ^3.22.0.
- `@handijitcom/data` ^2.3.0 and `@handijitcom/domain-attachment` ^1.1.1: the data process's host
  answers a promise or a value it cannot clone with `INTERNAL` and stays up (audit D01, DA01).

- `termLookupOf(sectorTerms)`: a term or undefined when neither the sector nor the engine has
  one (app-kit's `TermLookup`).

### Fixed

- A record screen's empty state read "İlk appointment.acc ekleyin": the engine gave app-kit's
  `RecordScreen` its term function, which answers a missing key with the key itself, so app-kit's
  own word for a missing accusative ("kaydı") never applied. The record screens now get
  `termLookupOf`'s lookup ("İlk kaydı ekleyin").

### Deprecated

- `identity.mark`, the logo's letters (D27): optional now, drawn only when the program has no
  pictogram.

### Changed

- `build/index.mjs`'s gzip budget is 33 kB (was 32 kB): with `termLookupOf` it measures 32.0 kB,
  at the old limit under Node 24's zlib.
- Comments and tests name the program by its id `oto-servis` (was `oto-servis-takip-programi`).

## [2.2.0] - 2026-12-13

The gaps M5b left: the form template's field editor and a part line's warehouse, serial and lot.
Additive; no schema change (no new migration step).

### Added

- The form template's field editor (`FormFieldEditor`, section 6.1 `form-templates`, "alan
  düzenleyici"): the draft's fields in order with their code, label, section, whether required
  and each kind's own settings (yes/no's normal answer, a choice's options and `multiple`, a
  number's unit and decimals, a measurement's normal band, a scale's ends, a text's lines, the
  photos' count; a signature has none), added, moved up or down and removed, saved as the draft
  (`forms.template.fields.save`) and published as a new revision from a day
  (`forms.template.publish`). Settings' form templates list has it as the record's "Alanlar" tab
  and makes a new template with its fields ("Alanlarıyla yeni form şablonu").
- `forms.template.fields.get`: a template's draft fields and the version its save carries.
- A part line's stock in the work order's editor (`PartStockPanel`, "Parça stoğu"): the warehouse
  it comes out of, among those that hold it with what each can still give; a serial-tracked
  part's serial picked among those in stock there that no other line holds
  (`parts.serial.assign`: the line's `serial_id`, quantity 1), a fitted serial let go before the
  line moves to another warehouse; otherwise where its quantity would come from (lot, expiry,
  location, as the stock allocates it) and what is missing. A lot-tracked part short on
  completion stays domain-work-order's `BLOCKED`, shown as the editor's problem.
- `parts.line.stockOptions`: those choices for a stocked part line.

### Changed

- `@handijitcom/engine-kit` ^1.7.1: its `trialRefusal` gives `details.reason` (`trialLimit`,
  `readOnly`); the engine's own addition of it is gone. The refusal is the same.

## [2.1.0] - 2026-12-13

FAZ4 M5b: the screens the first program (oto servis) needed (FAZ4 §17). Additive; no schema
change (no new migration step).

### Added

- The work order's editor (`WorkOrderEditor`, screen `work-order`, `belge-duzenleyici`): its head,
  its lines as a keyboard-filled sheet (labour, a part with or without its card, a service; the
  description, quantity, price, VAT and approval state edited in place; a line removed with
  Mod+Backspace), the add form (Enter adds and goes back to its first field; Enter under the last
  line comes to it), the engine's totals, the flow's transitions in the work order's state
  (complete among them; a reopening or a cancellation asks its reason), the print (Mod+P) and the
  timeline. Every write carries the version read (the line's, the work order's) and the editor
  reads both again after it, so a change made elsewhere is refused and shown, never overwritten.
- Billing on the screens: a completed work order's invoices (`WorkOrderInvoices`: one draft per
  payer, the coverage's payer split), an invoice's issue, collection into the till (cash, card,
  transfer) and its receipt printed on the 80 mm roll (`InvoicePanel`, also the Invoices screen's
  "Kes ve tahsil et" tab); the invoice list's `work-order` filter.
- The sector's words on every screen: the shell reads `core.terms.get` (`TermsProvider`,
  `useTerm`); the record screens, the hand-made screens' labels and sentences and the menu entries
  named by a term (`ServiceNavItem.term`; a sector's `rename` still wins) take them.
- `startServiceProgram({ setup })`: the sector's install (its lists, form templates and presets)
  through the engine's operations, awaited once the file is open and before the first window;
  `operationCall` (`/main`).
- `forms.template.fields.save`: a form template's draft fields through the engine (a sector's
  intake form, the field editor).
- `asset.plan.suggest` and the setting `asset.planDefaults` (section 8 `planDefaults`, K7): the
  sector's plan presets an object lacks, marked "öneri", offered on the vehicle's and the object's
  card (`ObjectPlans`) and added with one key.
- `testLicense` (`/testing`): the trial license signed by a test key that the host and a program's
  local build run on.
- `LINE_KIND_OPTIONS`, `LINE_APPROVAL_OPTIONS`, `workOrderTransitions` (the pure entry).

### Fixed

- The intake's work order type list was always empty: a record list answers its page without
  `ok`, which the screens read as a refusal (`rowsOf`). The delivery's and the other screens'
  record lists had the same fault.

### Changed

- The host shell loads ui's `tokens.css` and `fonts.css` (and report's styles): its screens are
  styled; its smoke test checks a token. The host's own license helper is gone (`testLicense`).

## [2.0.0] - 2026-12-13

Owner decision D33: a desktop program's backups stay on the user's computer only (the data
folder and the optional second folder); none goes to Han Dijit's server (ORTAK §12, FAZ4 §16).
The server upload (FAZ4 P3) is cancelled. No schema change.

### Removed

- The server backup's upload queue: `createUploadQueue`, `MAX_QUEUED` and the types
  `UploadItem`, `UploadQueue`, `UploadQueueStore` from `/main` (breaking); the `queue` option of
  `createServiceBackup`; the `upload-queue.json` store that `startServiceProgram` opened in the
  company's folder (a file left by 1.0.0 is no longer read).

## [1.0.0] - 2026-12-13

FAZ4 M5: the licence, the robustness, 1.0. **Schema frozen**: the `service_` step as released here
is the first of the chain; every later change is a new step (ORTAK §8).

### Added

- The trial and the read-only mode (ORTAK §11, `createServiceGuard` in `/main`, engine-kit's trial
  guard over the subscription in front of every page call and main's own writes): a new work
  order (its record, `intake.finish`, `workorder.freeRevisit.create`), vehicle (`vehicle.profile`,
  an `asset.object` of the vehicle type), kept item or part card is refused `LIMIT_REACHED`
  (`details.reason: trialLimit`) at the licence's limit (oto servis: `is_emri` 20, `arac` 30); an
  import commit adds at most what is left (`maxCreates`); once no licence is in force every write
  is refused `NOT_ENTITLED` (`details.reason: readOnly`) and reading, reports, backups and
  exports stay open. `serviceWriteChannels()`; `startServiceProgram({ writeChannels })` for the
  sector's.
- The shell's subscription (`@handijitcom/subscription/react`): the gate, the read-only strip with
  the ways on, the trial's corner with its counters (main's `service:trial`), the Add-ons screen
  (the sidebar's "Eklentiler") and the restart notice when the licence opens an add-on the start
  did not attach (main's `service:restart`). `ServiceShell` takes the subscription's client.
- The scheduler's jobs (section 5.3, `serviceJobs`, `SERVICE_JOBS`), each its module's and run at
  start: `recall.scan` and the new `safekeeping.uncollected.scan` (a task at each step of the
  notice schedule, 7, 15 and 30 days, once a step) and `feedback.scheduleCall` (a delivered work
  order without its call's task) nightly, `approval.remind` hourly.
- Scenarios S27 (S01, S07 and S13 offline and without add-ons; the licence's 72 hours), S28 (the
  `perf` script: 100,000 work orders, 1,000,000 lines; not in `verify`), S29 (`checkWorlds`, 200
  seeds over work orders, approvals, reservations, collections and safekeeping), S32 (the trial's
  limit, the read-only mode, the subscription, the add-on attached).
- Indexes of the lists, the scans and the reports: `service_part_wait (status)`,
  `service_recall (due_on)` and `(object_id, status)`, `service_complaint (account_id)` and
  `(work_order_id)`, `service_external_job (work_order_id)`.

### Changed

- A stage share rule's shares are engine-kit 1.7's `rows` field (`[{ stage, share }]`, the share a
  percentage with four decimals, `qty4`) instead of a text; app-kit 1.2 edits it. The commission
  statement shows a stage's label from the work order flows (domain-commission 1.1's
  `stageLabel`).
- R05's capacity is the staff's working hours over the period's days less the days away; a
  resource without working hours keeps its daily capacity.
- R16 and R33 open on the current month.
- Needs `@handijitcom/engine-kit` ^1.7.0, `@handijitcom/app-kit` ^1.2.0,
  `@handijitcom/domain-commission` ^1.1.0.

### Fixed

- A kept item is no longer taken in on a closed or cancelled work order (`WRONG_STATUS`,
  `workOrderEnded`; found by S29).

## [0.5.0] - 2026-12-13

FAZ4 M4b: the reports, the stage share and the before and after screen.

### Added

- Reports (section 6.5, `@handijitcom/report`): the wave 1 reports of the oto servis module set
  over the engine's SQL, each its owner module's and guarded by that module's read key: R01 daily
  summary, R02 open jobs, R03 waiting for approval, R04 parts waiting, R05 resource load, R08
  repeat faults and complaints, R09 deferred jobs and recovery, R10 periodic jobs due, R11 recall
  conversion, R16 work order profitability, R18 satisfaction and complaint closing time, R20
  coverage mix, R22 safekeeping, R24 technician performance and prim, R26 deposits and the rest
  to collect, R31 day-end cash by payment method, R33 revenue by service and product, R37 count
  variance and negative stock, R39 measurement comparison. Filters by period, work type, resource
  and account where the rows have them; keyset pages; totals per currency and unit; groupings.
  `dashboard.report.list` (by module), `.get` (the view without its SQL, the filter choices) and
  `.page`; the printout (A4, report's layout) and the Excel or CSV file are the `report` output
  through `outputs.render` / `outputs.excel`. The `Reports` screen (`ReportView`, nav `reports`)
  and a tile link form `reports/<id>`: the open work orders figure opens R02.
- Stage share ("aşama payı", domain-commission's `stage_share`): the rule's `stage_shares`
  (`kabul 20; onarim 80`), the staff who worked each stage of a work order
  (`commission.stageWork.get`, `.save`, the `service_stage_work` table), the calculation (a stage
  share labour line is one fact per stage and staff member, by domain-commission's `pickRule`)
  and the statement; the commission screen's "Aşama çalışanları" panel.
- "Öncesi ve sonrası" (`Compare`, nav `compare`): a work order's intake and delivery photos side
  by side by angle, printed or saved as the `comparison` output; main's `attachments:preview`
  (domain-attachment's preview and thumbnail).

### Changed

- `intake.compare`'s pairs carry the angle's label.
- `outputs:excel` writes a CSV file when `params.format` is `csv`.
- The open work orders tile links to R02 instead of the work order list.

## [0.4.0] - 2026-12-13

FAZ4 M4, follow-up and the dashboard.

### Added

- `recall`: the scan (`recall.scan`; a maintenance plan on its reminder day, the earlier of the
  calendar and domain-asset's meter forecast, and a deferred line within `recall.deferredLeadDays`
  of its day; once per source and due day; a customer without consent marked
  `excluded_no_consent` by the message add-on's register, re-read at each scan), the list as a
  record (`recall.recall`: dismissed by hand, filters reason, status, consent), the call list
  output `call-list` (the way without the add-on), the campaign (`recall.campaign.wizard`: only
  the listed rows whose customer consents, domain-communication's campaign over the
  `service_recall` audience, a daily capacity's worth a day; `NOT_ENTITLED` without the add-on),
  `recall.markInvited`, `recall.markBooked`, a booked or invited row converted when a work order
  is opened for its object, `recall.conversion`.
- `feedback`: the satisfaction call's task `feedback.callAfterDays` after the delivery (with the
  add-on the `feedback_score` template goes too), `feedback.score.record` (one score a work
  order, domain-communication's `communication_satisfaction`), a score at or below
  `feedback.lowScore` opens a `low_score` complaint with its task, the complaint as a record
  (`feedback.complaint`, `service_complaint`), `feedback.complaint.open`, `.close` (only with its
  resolution, which also closes the task).
- `commission`: domain-commission's rules as a record (`commission.rule`: percent, per job,
  hourly; scoped by repair type, service and staff member), rule periods computed from the work
  orders (`commission.period.compute`: the labour after discount, VAT left out, of the work
  orders completed in the period, on the line's staff member; a return job's labour left out; a
  confirmed return job takes back its earlier job's prim within the rule's window),
  `commission.period.approve` (`PERIOD_LOCKED` after), `.markPaid`, `.list`,
  `commission.statement` and the package's `commission-statement` output.
- `dashboard`: `dashboard.tiles`, the tiles each module registers (report's dashboard tiles,
  each under its module's read key): four figures (open work orders, today's collection, waiting
  approvals, waiting parts, recalls), today's plan and the attention list (overdue tasks, open
  complaints); the `Dashboard` screen with ui `Stat`.
- `messaging`: triggers as a record (`messaging.trigger`, E14: a work order's status or stage, a
  part wait's status); with the add-on the matching triggers send (domain-communication's
  `fire`), without it each opens a "Müşteriye bilgi ver" task.
- `staff.availability.hours` and `.save`: a technician's weekly working hours
  (domain-scheduling's availability of its resource).
- `sample`: the workshop's set (25 vehicles with their plans, 40 work orders, 3 lifts, 4
  technicians, 60 part cards, 6 deferred jobs, 8 tyre sets), marked sample data and out of the
  trial counters; a script is told the day and the sector's stage set. The tour (`SERVICE_TOUR`,
  eight stops of the modules on, the `tour` registration point; ui `Tour` in the shell).
- Screens `Dashboard`, `Recalls`, `Feedback`, `Commission`; the triggers in Settings.
- `/testing`: `createFakeMessageAddon` (a sender and a consent register; off and on) and the
  test world's `restart`. Scenarios S05, S15, S16.

### Changed

- domain-product 2.2: the catalog's kinds are parça → `stock`, sarf → `consumable`, hizmet →
  `service`, işçilik → `labor`; a card has its part quality class and its support days, printed
  on the delivery receipt. domain-stock 1.1.1.
- A sample load marks every registered table's new rows by its key (a work order's totals too),
  so clearing the sample leaves nothing behind.

## [0.3.0] - 2026-12-13

FAZ4 M3, the workshop's flow.

### Added

- `staff`: skills and staff cards as records (`staff.skill`, `staff.employee`, domain-employee
  over a contact of its own) and the "could not come" mark (`staff.availability.markAbsent`, the
  work orders it meets).
- `planning`: resources (a lift, a technician, a team, a vehicle) and appointments as records
  (`planning.resource`, `planning.appointment`, V20's conflict with a reasoned override),
  `planning.appointment.cancel`, the day plan with its pool (`planning.board`), the assignment
  (`planning.assign`: the plan entry, the planned times, the flow's `plan` step), the workshop
  board by state or resource (`planning.workshopBoard`, `planning.moveCard`), the first resource
  to come free (`planning.suggestResource`, V15) and the candidates for an absence
  (`planning.reschedule.suggest`).
- `approval`: domain-customer-approval's request for chosen lines with or without the six-digit
  code (`approval.request`), the answer line by line with the work order's lines following it
  (`approval.answer`; K-3: a deferral needs its urgency and day, `partial` is refused), the
  queue, the request, the withdrawal, the new request, the evidence (`approval.queue`, `.get`,
  `.withdraw`, `.reissue`, `.evidence.attach`), K-2's automatic approval under
  `approval.autoThreshold` (the reason in the work order's journal) and K-4's one task per
  request unanswered for `approval.remindAfterHours` (`approval.remind`).
- `safekeeping`: domain-safekeeping's items as a record (`safekeeping.item`; the sector's "Lastik
  oteli"), the intake with a work order (`safekeeping.item.receive`), the first free bin, the
  placement by scanning the bin then the label, the hand-back that checks the label (`BLOCKED`
  `details.reason: labelMismatch`, nothing written), an item marked ready (`safekeeping.ready`),
  the uncollected list, the notice log, the occupancy grid with the weekly flow and the bins
  (`safekeeping.bin.save`, in the "EMANET" warehouse). An open item keeps its work order from
  closing (the `service.open_safekeeping` requirement on `close`, §3.4.5).
- `intake`: the counter's steps through the owners' operations (`intake.start`, `intake.finish`:
  the work order, the meter, the intake form, the deferred lines moved in, the goods kept, the
  plan), the signature in the intake form (`intake.signature.capture`), the delivery
  (`intake.delivery.verify`, `intake.delivery.complete`: the scanned label checked first, the
  goods handed back, the payment, `deliver` and, with nothing kept, `close`) and the before and
  after pairs (`intake.compare`).
- Outputs `intake-receipt`, `delivery-receipt` (A4, A5, 80 mm), `label` (60×40, 40×30, 100×50: an
  object, a work order's key tag, a kept item, a bin, a part), `approval-list`,
  `safekeeping-receipt` (domain-safekeeping's slips and pick list), `service-report` and
  `comparison`; a provider is told its layout.
- `/main`: a printout of the intake, the delivery, the approval list or the comparison gets its
  work order's photos and signatures (domain-attachment's `printables`); `intake:signature`
  stores the signature's PNG as the work order's attachment.
- Screens: the intake wizard and the delivery (`Intake`, F2), the approval queue (`Approvals`,
  F8), the day plan (`DayPlan`, F4), the workshop board, the re-planning, the safekeeping grid
  with placement and hand-back, the uncollected list; the records of staff, resources,
  appointments and items; the skills in Settings.
- Settings `approval.autoThreshold`, `approval.remindAfterHours`, `intake.angles`.
- Scenarios S01 (whole), S02, S11; the account import's duplicate suggestion.

### Changed

- engine-kit 1.6: the account import names the accounts a row may be by its phone or tax number
  (section 4.2, Hesap) and takes each row's choice (new, update, skip); the tax number is a code
  field.
- ui 3.21: the intake's signature is drawn with `SignaturePad`.
- The parts' main warehouse is never the safekeeping warehouse.

## [0.2.0] - 2026-12-13

FAZ4 M2, parts and commerce.

### Added

- `parts`: the lines waiting for stock ("Sipariş edilecek", `parts.toOrder.list`, `.retry`) and
  their waits (`service_part_wait`, record `parts.wait`, `parts.wait.update`, event
  `parts.wait.changed`); purchase orders drafted per supplier and issued (record
  `parts.purchase-order`, `parts.purchaseOrder.draft`, `.issue`); the goods receipt
  (`parts.receive`: a purchase dispatch whose stock comes in, serial and lot parts, the waiting
  lines reserving in their order, a work order waiting for parts resumed); `parts.serial.assign`,
  `parts.supplierReturn` and its list, `parts.countVariance.usage` (R37). The main warehouse
  "ANA" and the series `SAS` and `MKB` are presets; a stocked card's part line comes out of the
  main warehouse.
- `billing`: the payer split by coverage type (K-1, the payer's part shared over the VAT rates
  with `largestShare`, `splitPayers`), the period invoice of a fleet or a company
  (`billing.invoice.periodic`), deposits (`billing.deposit.take`, `.apply`, `.list`), the till's
  cash session (`billing.cashSession.open`, `.current`, `.close`) and the day end
  (`billing.dayEnd`); the series and the tills as Settings records (`billing.series`,
  `billing.till`); the till "Kasa" made at the first start.
- Outputs `purchase-order` (A4 + Excel), `invoice`, `period-report` (A4 + Excel, `report`'s
  layout and tables) and `cash-close` (domain-treasury's closing report); `outputs.merge` (one
  output's records on pages of one document) and `outputs.excel`; an output's `params`.
- `/main`: `outputs:print`, `outputs:pdf`, `outputs:merge`, `outputs:excel`, `outputs:printers`
  (`@handijitcom/print/electron` over a hidden window) and `attachments:add` (domain-attachment's
  service in main).
- The cash close screen (`CashClose`), the screens of the waits and the purchase orders, the
  series and tills in Settings, the company's logo in Settings and on every printout (D30).
- The open work orders in `party.parentAccount.summary` and `party.caller.lookup` (with the last
  visit), the work orders and repair total of the last 24 months in `asset.object.history`; a
  completion's warning when a part's stock went below zero.
- Scenarios S07, S13 (without the brand claim line, FAZ4 §7 R4) and S14.

### Changed

- engine-kit 1.5: the records' own export and import channels (`<channel>:export`,
  `import-preview`, `import-commit`, `import-undo`) replace the engine's export and dry run;
  `transfer.import.preview` is removed, `transfer.export.tables` gathers the records' exports.
  A backup's attachment files are named by engine-kit's data host; `backupRequester` and
  `transfer.attachments.names` are removed.
- data 2.2 (the company logo; backups started together no longer collide), electron 1.5 (the
  tray is `createTray`), `@handijitcom/decimal` a peer dependency.
- The product record has its serial or lot tracking.

## M1b-2

FAZ4 M1, part b-2 (closes M1).

### Added

- `transfer`: the Excel export of accounts, products, vehicles and work orders, the import's dry
  run with errors, warnings and duplicate suggestions, the journal check of a restored file; the
  backup (data's one-file zip without a password, D32, with its attachments) and its restore in
  `/main`, the automatic backup on app-kit's scheduler and at close, the server upload queue
  (kept, not sent: the server's end is not built).
- `sample`: `sample.load` / `sample.clear` / `sample.status`, a program's script or the engine's
  tiny set, every row marked in `data_sample`.
- `shell`: the global search (`shell.search`), the company's identity (`shell.company.*`,
  D30), the React shell (sidebar, Ctrl+K, Ctrl+Shift+P, Settings: company, backup, transfer and
  sample, lists).
- The `/main` (`startServiceProgram`) and `/preload` (`exposeServiceBridge`) entries and the
  `host/` Electron shell with its spawn smoke test.
- The tag record (`party.tag`); an account's tags are an engine-kit `ref-list` with its filter.
- The work order's planned start and end (`wall-time`); the deferred list's urgency filter.
- Scenarios S01-kısa (to the restore into another folder) and S12.

### Changed

- engine-kit 1.4, domain-reminder 1.2 (tasks through its synchronous task service),
  domain-work-order 1.2, domain-commercial-document 1.1 (an invoice list of several accounts).

## M1b-1

FAZ4 M1, part b-1.

### Added

- The modules `workorder` (types and orders as records over domain-work-order, the flow's
  transitions on `@handijitcom/workflow` with the reopen permission and the intake form's
  completion check, lines from the catalog, approvals, deferred work, repeats, the free revisit,
  coverage, timeline, profitability; domain-stock's `warn` policy, K-6), `billing` (a paid
  order's invoice draft, its issue and a collection allocated to it), `messaging` (templates as
  ready texts, tasks; sending and the outbox through the message add-on only) and `outputs`
  (the `work-order` and `receipt` printouts in doc-template's store), with their permissions,
  operations, screens and tests (S01-kısa up to printing).
- The card's preferred channel, source and tags, the message consent read from the add-on, and
  restore for accounts, locations and contact persons (domain-party 1.2).

### Changed

- Record channels are `module.record` (ORTAK §10, engine-kit 1.3), served by engine-kit's
  `serviceRecordOps`; the record client is app-kit 1.1's `createRecordClient`. The engine's
  `bridgeRecordOps` and `createRecordClient` are removed.
- The migration chain takes each package's own `<NAME>_MODULE`; the engine's adapters are
  removed.

## [0.1.0] - 2026-12-13

First version (FAZ4 M1, part a); not published yet.

### Added

- The module catalog of the engine document §2 (29 modules, their required and optional edges,
  waves) and the start-up check of a program's module set (`assertModuleSet`, scenario S31).
- The `service_` schema of §3.1 as one step (`SERVICE_SCHEMA_SQL`, eleven work tables and
  `service_schema`) and the migration chain of the wave 1 packages in ORTAK §8's order
  (`SERVICE_MIGRATION_CHAIN`).
- The data process (`createServiceDataHost`) on `@handijitcom/engine-kit`'s data host, with the
  modules `core`, `party`, `attachments`, `catalog`, `asset`, `vehicle` and `forms`: their
  records (accounts, locations, contact persons, products, brands, fault codes, object types,
  objects, plan rules, vehicles, form templates), their §5.2 operations, permissions
  (`service.<module>.<action>`), channel rules and the trial counters of §10.
- The record screens (`ServiceRecordScreen`, `createRecordClient`) on app-kit's `RecordScreen`.
- A test world (`createTestWorld`, `createHookProbe`) on a temporary `node:sqlite` file with every
  module on.
