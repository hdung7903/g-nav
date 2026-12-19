// ZNav Settings App (runs in the Zepp app). Searching is done by the side service
// (settings app cannot fetch): we write `searchQuery`, it writes `searchResults`.
const PROFILES = [
  { key: 'foot', label: 'Walk / Đi bộ' },
  { key: 'bike', label: 'Bike / Xe đạp' },
  { key: 'car', label: 'Car / Ô tô' },
]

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
