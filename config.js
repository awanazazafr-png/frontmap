// Настройки сайта. Меняй только то, что стоит справа от двоеточия, в кавычках или true/false.
// Этот файл можно править отдельно, остальные файлы трогать не нужно.
window.CONFIG = {
  siteTitle: 'Карта',      // название вкладки в браузере
  title: '',               // надпись на карте. Пусто = ничего не показывать
  showMethod: false,       // кнопка «Методика» в настройках: true = показать, false = скрыть
  theme: 'auto',           // 'auto' (как в телефоне), 'light' (светлая) или 'dark' (тёмная)

  // Данные карты (файлы лежат в этой же папке репозитория)
  dataFiles: [
    'Based War Map1.json',
    'Based War Map2.json',
    'Based War Map3.json'
  ],
  defaultDate: '2026-12-09',   // дата для объектов, у которых дата не найдена

  // Подложка карты (OpenFreeMap)
  styleLight: 'https://tiles.openfreemap.org/styles/positron',
  styleDark: 'https://tiles.openfreemap.org/styles/dark',

  // Стороны: подпись и цвет
  sides: {
    ru:   {label: 'Контроль РФ',          color: '#d64541'},
    ua:   {label: 'ЗСУ вернули контроль', color: '#2f6fd6'},
    none: {label: 'Серая зона',           color: '#7f8c8d'}
  },

  // Статусы: подпись, пояснение, прозрачность заливки и цвет точек
  statuses: {
    geolocated: {label: 'Геолокация',  hint: 'место привязано по видео или снимкам',        op: 0.45, color: '#1e8449'},
    agreed:     {label: 'Согласовано', hint: 'подтверждают источники обеих сторон',         op: 0.45, color: '#1e8449'},
    claimed:    {label: 'Заявлено',    hint: 'заявление одной стороны, без подтверждения',  op: 0.25, color: '#d68910'},
    disputed:   {label: 'Спорно',      hint: 'заявления противоречат друг другу',           op: 0.30, color: '#7d3c98'}
  },

  // Надписи интерфейса
  text: {
    settings: 'Настройки',
    layersFront: 'Зоны и линии',
    layersEvents: 'События за',
    measure: 'Измерить площадь',
    legend: 'Условные обозначения',
    theme: 'Тема',
    themeAuto: 'Авто',
    themeLight: 'Светлая',
    themeDark: 'Тёмная',
    method: 'Методика'
  }
};
