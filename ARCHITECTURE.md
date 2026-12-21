# Архитектура AZZA Panel

Схемы описывают текущую реализацию в `index.html` (панель) и `apps-script/Code.gs` (Google Apps Script). Локально эти файлы называются `AZZA_Emeliyyat_Paneli_Bulud.html` и `AZZA_Panel_Bulud_Script.gs`.

## 1. Компоненты и хранение

```mermaid
flowchart LR
    U["Пользователь"] --> UI["AZZA Panel<br/>HTML / JavaScript"]
    UI --> APP["Операционные разделы<br/>смены · вода · мойка<br/>отходы · отпуска · журнал"]
    APP --> STATE["Состояние S<br/>единый JSON"]
    STATE --> LS["localStorage<br/>локальная копия и офлайн-работа"]
    UI --> CFG["Настройки браузера<br/>localStorage"]
    CFG -. "режим, URL, имя устройства" .-> UI
    CFG -. "ID выбранного файла" .-> IDB["IndexedDB"]

    UI -->|режим Cloud: GET / POST| GAS["Google Apps Script<br/>doGet / doPost"]
    GAS --> PROPS["Script Properties<br/>fileId · rev · at · by"]
    GAS --> DRIVE["Google Drive<br/>AZZA_panel_ortaq.json"]
    GAS -->|ежедневная копия| BACKUP["Google Drive<br/>AZZA_panel_ehtiyat_YYYY-MM-DD.json"]

    UI -->|альтернативный режим File| HANDLE["File System Access API<br/>общий JSON-файл"]
    HANDLE --> IDB

    UI -->|экспорт вручную| XLSX["Excel-файлы / JSON-бэкап"]
```

В режиме Cloud источником общей версии выступает JSON-файл в Google Drive. Локальная копия сохраняется отдельно для работы без сети. Режим File — альтернативный способ совместной работы через общий файл; это не дополнительный слой облачного режима.

## 2. Структура данных

Данные предметных разделов и метаданные синхронизации хранятся одним JSON-объектом. Детали строк разделов могут различаться; записи с идентификаторами объединяются по `id`.

```mermaid
classDiagram
    class PanelState {
        +number version
        +ShiftData shifts
        +Holiday[] holidays
        +WaterData water
        +BoxData boxes
        +WasteData waste
        +VacationData vacation
        +ChangeLogEntry[] _log
        +object _del
        +string _rev
        +number _at
        +string _by
    }

    class ShiftData {
        +object months
        +ShiftGroup[] groups
    }
    class ShiftGroup {
        +string name
        +Employee[] emps
        +object codes
    }
    class Employee {
        +string id
        +string name
        +string[] codes
    }
    class WaterData {
        +string meter
        +number startReading
        +string startDate
        +WaterRow[] rows
    }
    class BoxData {
        +object targets
        +BoxRow[] rows
    }
    class WasteData {
        +object params
        +WasteRow[] meiset
        +WasteRow[] vaxti
        +WasteRow[] emal
        +WasteRow[] plastik
        +WasteRow[] cirkab
        +WasteRow[] satis
    }
    class VacationData {
        +string openingDate
        +Employee[] employees
        +VacationRecord[] records
        +BGWorkRecord[] bgWork
    }
    class ChangeLogEntry {
        +number t
        +string by
        +string sec
        +string act
        +string id
    }

    PanelState *-- ShiftData
    ShiftData *-- ShiftGroup
    ShiftGroup *-- Employee
    PanelState *-- WaterData
    PanelState *-- BoxData
    PanelState *-- WasteData
    PanelState *-- VacationData
    PanelState o-- ChangeLogEntry
```

`_rev`, `_at` и `_by` описывают ревизию, время и автора последней синхронизации. `_del` хранит маркеры удалений для согласования параллельных изменений; `_log` ограничен последними 600 событиями.

## 3. Синхронизация и конфликт версий

```mermaid
sequenceDiagram
    autonumber
    actor User as Пользователь
    participant Panel as Панель в браузере
    participant Local as localStorage
    participant GAS as Apps Script
    participant Props as Script Properties
    participant Drive as Google Drive

    User->>Panel: Изменение данных
    Panel->>Panel: stamp(): обновить _t, _log, _del
    Panel->>Local: Сохранить JSON сразу
    Panel-->>Panel: Отложенный syncNow()

    Panel->>GAS: GET ?key=…&meta=1
    GAS->>Props: Прочитать rev
    Props-->>GAS: Текущая ревизия
    GAS-->>Panel: rev / at / by
    alt Ревизия изменилась
        Panel->>GAS: GET ?key=…
        GAS->>Drive: Прочитать общий JSON
        Drive-->>GAS: Состояние данных
        GAS-->>Panel: Данные + rev
        Panel->>Panel: Если есть локальные изменения — mergeAll()
    else Общая ревизия не изменилась
        Note over Panel,GAS: Продолжить только при локальных изменениях
    end

    opt Режим записи и есть локальные изменения
        Panel->>GAS: POST {baseRev, data}
        GAS->>GAS: LockService + проверка baseRev
        alt baseRev актуален
            GAS->>Drive: Записать общий JSON
            GAS->>Props: Обновить rev / at / by
            GAS->>Drive: Создать резервную копию (не чаще раза в день)
            GAS-->>Panel: {ok, rev}
        else Конфликт ревизий
            GAS->>Drive: Прочитать текущий JSON
            GAS-->>Panel: {conflict, rev, data}
            Panel->>Panel: mergeAll() и повторная отправка
        end
    end
    Panel->>Local: Обновить локальную копию
```

Обновление также запускается периодическим опросом, восстановлением видимости вкладки и событием `online`. В режиме просмотра панель получает общие изменения, но не отправляет их.
