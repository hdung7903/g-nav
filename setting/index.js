// ZNav Settings App (runs in the Zepp app). Searching is done by the side service
// (settings app cannot fetch): we write `searchQuery`, it writes `searchResults`.
const PROFILES = [
  { key: 'foot', label: 'Walk / Đi bộ' },
  { key: 'bike', label: 'Bike / Xe đạp' },
  { key: 'car', label: 'Car / Ô tô' },
]

const MAP_PROVIDERS = [
  { key: 'carto-dark', label: 'CARTO Dark (AMOLED)' },
  { key: 'carto-light', label: 'CARTO Light' },
  { key: 'custom', label: 'Custom' },
]
const MAP_ZOOMS = ['15', '16', '17']

function readJson(v, fallback) {
  if (!v) return fallback
  try {
    return typeof v === 'string' ? JSON.parse(v) : v
  } catch (e) {
    return fallback
  }
}

AppSettingsPage({
  build(props) {
    const store = props.settingsStorage
    const dest = readJson(store.getItem('destination'), null)
    const profile = store.getItem('profile') || 'foot'
    const results = readJson(store.getItem('searchResults'), [])
    const status = store.getItem('searchStatus') || ''

    const statusText =
      status === 'searching' ? 'Searching... / Đang tìm...'
      : status === 'empty' ? 'No results / Không có kết quả'
      : status === 'error' ? 'Search failed / Lỗi tìm kiếm'
      : ''

    const mapProvider = MAP_PROVIDERS.some((p) => p.key === store.getItem('mapProvider'))
      ? store.getItem('mapProvider')
      : 'carto-dark'
    const mapZoom = MAP_ZOOMS.includes(store.getItem('mapZoom')) ? store.getItem('mapZoom') : '16'
    const mapWarn = store.getItem('mapWarning')
    const mapWarnText =
      mapWarn === 'BAD_CUSTOM_URL' ? 'Custom URL invalid (needs https and {z}/{x}/{y}); using CARTO Dark'
      : mapWarn === 'OSM_TILE_POLICY' ? 'tile.openstreetmap.org forbids app use; using CARTO Dark'
      : ''
    const choiceStyle = (on) => ({
      fontSize: '14px',
      borderRadius: '20px',
      margin: '4px',
      background: on ? '#1a73e8' : '#999',
      color: 'white',
    })

    const card = { padding: '12px', margin: '8px 0', borderRadius: '8px', background: '#f2f2f2' }

    return View({ style: { padding: '12px 16px' } }, [
      Text({ bold: true, paragraph: true, style: { fontSize: '20px' } }, 'ZNav'),

      Section({}, [
        Text({ bold: true }, 'Destination / Điểm đến'),
        View({ style: card }, [
          Text({}, dest ? dest.name : 'None / Chưa chọn'),
        ]),
        dest
          ? Button({
              label: 'Clear / Xóa',
              style: { fontSize: '14px', borderRadius: '20px', background: '#d33', color: 'white' },
              onClick: () => {
                store.removeItem('destination')
              },
            })
          : null,
      ]),

      Section({}, [
        Text({ bold: true }, 'Travel mode / Phương tiện'),
        View(
          { style: { display: 'flex', flexDirection: 'row', flexWrap: 'wrap' } },
          PROFILES.map((p) =>
            Button({
              label: (p.key === profile ? '● ' : '○ ') + p.label,
              style: {
                fontSize: '14px',
                borderRadius: '20px',
                margin: '4px',
                background: p.key === profile ? '#1a73e8' : '#999',
                color: 'white',
              },
              onClick: () => store.setItem('profile', p.key),
            }),
          ),
        ),
      ]),

      Section({}, [
        Text({ bold: true }, 'Map / Bản đồ'),
        Text({ paragraph: true, style: { fontSize: '12px' } }, 'Tile source / Nguồn bản đồ (CARTO Dark recommended for AMOLED / khuyên dùng cho AMOLED)'),
        View(
          { style: { display: 'flex', flexDirection: 'row', flexWrap: 'wrap' } },
          MAP_PROVIDERS.map((p) =>
            Button({
              label: (p.key === mapProvider ? '● ' : '○ ') + p.label,
              style: choiceStyle(p.key === mapProvider),
              onClick: () => store.setItem('mapProvider', p.key),
            }),
          ),
        ),
        mapProvider === 'custom'
          ? TextInput({
              label: 'Custom tile URL / Địa chỉ tile tùy chỉnh',
              placeholder: 'https://api.maptiler.com/maps/streets-v2/256/{z}/{x}/{y}.png?key=KEY',
              value: store.getItem('mapCustomUrl') || '',
              onChange: (value) => {
                store.setItem('mapCustomUrl', value)
              },
            })
          : null,
        mapProvider === 'custom'
          ? Text({ paragraph: true, style: { fontSize: '12px' } }, 'Must be https and contain {z} {x} {y}. API keys stay on the phone and are never sent to the watch / Key chỉ lưu trên điện thoại, không gửi tới đồng hồ.')
          : null,
        mapWarnText ? Text({ paragraph: true, style: { fontSize: '12px', color: '#d32f2f' } }, mapWarnText) : null,
        Text({ paragraph: true, style: { fontSize: '12px' } }, 'Zoom'),
        View(
          { style: { display: 'flex', flexDirection: 'row', flexWrap: 'wrap' } },
          MAP_ZOOMS.map((z) =>
            Button({
              label: (z === mapZoom ? '● ' : '○ ') + z,
              style: choiceStyle(z === mapZoom),
              onClick: () => store.setItem('mapZoom', z),
            }),
          ),
        ),
        Text({ paragraph: true, style: { fontSize: '12px' } }, '16 = default. 17 = more detail, more tiles to transfer / chi tiết hơn, tải nhiều tile hơn.'),
        Text({ paragraph: true, style: { fontSize: '12px', color: '#666' } }, 'Map tiles © OpenStreetMap contributors, © CARTO. Free tile services have fair-use limits.'),
        Text({ paragraph: true, style: { fontSize: '12px', color: '#666' } }, 'CARTO free basemaps: non-commercial / low volume only.'),
      ]),

      Section({}, [
        Text({ bold: true }, 'Search / Tìm địa điểm'),
        TextInput({
          label: 'Address or place / Địa chỉ hoặc tên địa điểm',
          placeholder: 'e.g. Hồ Gươm, Hà Nội',
          value: store.getItem('searchQuery') || '',
          onChange: (value) => {
            store.setItem('searchQuery', value)
          },
        }),
        statusText ? Text({ paragraph: true }, statusText) : null,
        ...results.map((r) =>
          View(
            {
              style: { ...card, fontSize: '14px' },
              onClick: () => {
                store.setItem('destination', JSON.stringify({ name: r.name, lat: r.lat, lon: r.lon }))
                store.setItem('searchResults', '[]')
                store.setItem('searchStatus', '')
              },
            },
            [Text({}, r.name)],
          ),
        ),
      ]),
    ])
  },
})
