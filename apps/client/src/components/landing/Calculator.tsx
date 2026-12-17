'use client'

import { useState } from 'react'
import { Button } from '@/components/atoms/Button'
import { Badge } from '@/components/atoms/Badge'
import { calcParlay, calcSimpleBet } from '@/lib/betting-math'
import { Calculator as CalculatorIcon, DollarSign, Percent, TrendingUp, RotateCcw } from 'lucide-react'

type CalculatorMode = 'simple' | 'parlay'

export function Calculator() {
  const [mode, setMode] = useState<CalculatorMode>('simple')
  const [stake, setStake] = useState<string>('100')
  const [odds, setOdds] = useState<string>('2.50')
  const [parlayOdds, setParlayOdds] = useState<string[]>(['1.50', '2.00', ''])

  const simple = calcSimpleBet(stake, odds)
  const parlay = calcParlay(stake, parlayOdds)
  const money = (n: number | undefined) => (n === undefined ? '—' : `$${n.toFixed(2)} MXN`)

  const resetCalculator = () => {
    setStake('100')
    setOdds('2.50')
    setParlayOdds(['1.50', '2.00', ''])
  }

  const addParlayLeg = () => {
    if (parlayOdds.length < 10) {
      setParlayOdds([...parlayOdds, ''])
    }
  }

  const removeParlayLeg = (index: number) => {
    if (parlayOdds.length > 2) {
      setParlayOdds(parlayOdds.filter((_, i) => i !== index))
    }
  }

  const updateParlayOdds = (index: number, value: string) => {
    const newOdds = [...parlayOdds]
    newOdds[index] = value
    setParlayOdds(newOdds)
  }

  return (
    <div>
      <div className="max-w-4xl mx-auto">
        {/* Header */}
        <div className="text-center mb-8">
          <Badge variant="success" size="md" className="mb-3">
            Nuevo
          </Badge>
          <h2 className="text-3xl md:text-4xl font-display font-bold text-text-primary mb-3">
            Calculadora de <span className="gradient-text">Apuestas</span>
          </h2>
          <p className="text-text-secondary max-w-xl mx-auto">
            Calcula tus ganancias potenciales, probabilidades implícitas y apuestas combinadas
          </p>
        </div>

        {/* Mode Selector */}
        <div className="flex justify-center gap-2 mb-8">
          {[
            { id: 'simple', label: 'Simple', icon: CalculatorIcon },
            { id: 'parlay', label: 'Combinada', icon: TrendingUp },
          ].map((m) => (
            <button
              key={m.id}
              onClick={() => setMode(m.id as CalculatorMode)}
              aria-pressed={mode === m.id}
              className={`flex items-center gap-2 px-4 py-2.5 rounded-xl font-medium transition-all ${
                mode === m.id
                  ? 'bg-accent-primary text-white'
                  : 'bg-bg-secondary text-text-secondary hover:bg-bg-tertiary border border-border'
              }`}
            >
              <m.icon className="w-4 h-4" />
              {m.label}
            </button>
          ))}
        </div>

        {/* Calculator Card */}
        <div className="bg-bg-secondary rounded-2xl border border-border p-6 md:p-8">
          {mode === 'simple' ? (
            <>
              {/* Simple Bet Calculator */}
              <div className="grid md:grid-cols-2 gap-6">
                {/* Inputs */}
                <div className="space-y-4">
                  <h3 className="font-semibold text-text-primary flex items-center gap-2">
                    <DollarSign className="w-5 h-5 text-accent-primary" />
                    Datos de la Apuesta
                  </h3>

                  <div>
                    <label htmlFor="calc-stake-simple" className="block text-sm text-text-secondary mb-1.5">
                      Monto a apostar (MXN)
                    </label>
                    <input
                      id="calc-stake-simple"
                      type="number"
                      min="0"
                      value={stake}
                      onChange={(e) => setStake(e.target.value)}
                      placeholder="100"
                      className="w-full px-4 py-3 bg-bg-tertiary border border-border rounded-xl text-text-primary placeholder:text-text-muted focus:outline-none focus:border-accent-primary focus:ring-1 focus:ring-accent-primary"
                    />
                  </div>

                  <div>
                    <label htmlFor="calc-odds" className="block text-sm text-text-secondary mb-1.5">
                      Cuota (decimal)
                    </label>
                    <input
                      id="calc-odds"
                      type="number"
                      step="0.01"
                      min="1.01"
                      value={odds}
                      onChange={(e) => setOdds(e.target.value)}
                      placeholder="2.50"
                      className="w-full px-4 py-3 bg-bg-tertiary border border-border rounded-xl text-text-primary placeholder:text-text-muted focus:outline-none focus:border-accent-primary focus:ring-1 focus:ring-accent-primary"
                    />
                  </div>

                  <button
                    onClick={resetCalculator}
                    className="flex items-center gap-2 text-text-tertiary hover:text-text-secondary transition-colors text-sm"
                  >
                    <RotateCcw className="w-4 h-4" />
                    Reiniciar
                  </button>
                </div>

                {/* Results */}
                <div className="space-y-4">
                  <h3 className="font-semibold text-text-primary flex items-center gap-2">
                    <TrendingUp className="w-5 h-5 text-accent-success" />
                    Resultados
                  </h3>

                  <div className="space-y-3">
                    <div className="p-4 bg-bg-tertiary rounded-xl">
                      <p className="text-text-tertiary text-sm mb-1">Ganancia Potencial</p>
                      <p className="text-2xl font-bold text-accent-success">
                        {money(simple?.payout)}
                      </p>
                    </div>

                    <div className="p-4 bg-bg-tertiary rounded-xl">
                      <p className="text-text-tertiary text-sm mb-1">Beneficio Neto</p>
                      <p className="text-xl font-bold text-text-primary">
                        {money(simple?.profit)}
                      </p>
                    </div>

                    <div className="p-4 bg-bg-tertiary rounded-xl">
                      <p className="text-text-tertiary text-sm mb-1">Probabilidad Implícita</p>
                      <p className="text-xl font-bold text-accent-primary">
                        {simple ? `${simple.impliedProbability.toFixed(1)}%` : '—'}
                      </p>
                    </div>
                  </div>
                </div>
              </div>
            </>
          ) : (
            <>
              {/* Parlay Calculator */}
              <div className="grid md:grid-cols-2 gap-6">
                {/* Inputs */}
                <div className="space-y-4">
                  <h3 className="font-semibold text-text-primary flex items-center gap-2">
                    <TrendingUp className="w-5 h-5 text-accent-primary" />
                    Apuesta Combinada
                  </h3>

                  <div>
                    <label htmlFor="calc-stake-parlay" className="block text-sm text-text-secondary mb-1.5">
                      Monto a apostar (MXN)
                    </label>
                    <input
                      id="calc-stake-parlay"
                      type="number"
                      min="0"
                      value={stake}
                      onChange={(e) => setStake(e.target.value)}
                      placeholder="100"
                      className="w-full px-4 py-3 bg-bg-tertiary border border-border rounded-xl text-text-primary placeholder:text-text-muted focus:outline-none focus:border-accent-primary focus:ring-1 focus:ring-accent-primary"
                    />
                  </div>

                  <div className="space-y-2">
                    <label className="block text-sm text-text-secondary">
                      Cuotas de selecciones
                    </label>
                    {parlayOdds.map((odd, index) => (
                      <div key={index} className="flex items-center gap-2">
                        <span className="w-6 h-6 rounded-full bg-accent-primary/20 text-accent-primary text-xs font-bold flex items-center justify-center shrink-0">
                          {index + 1}
                        </span>
                        <input
                          type="number"
                          step="0.01"
                          min="1.01"
                          value={odd}
                          onChange={(e) => updateParlayOdds(index, e.target.value)}
                          placeholder={`Cuota ${index + 1}`}
                          aria-label={`Cuota de la selección ${index + 1}`}
                          className="flex-1 px-3 py-2 bg-bg-tertiary border border-border rounded-lg text-text-primary placeholder:text-text-muted focus:outline-none focus:border-accent-primary text-sm"
                        />
                        {parlayOdds.length > 2 && (
                          <button
                            onClick={() => removeParlayLeg(index)}
                            aria-label={`Quitar selección ${index + 1}`}
                            className="p-1.5 text-text-tertiary hover:text-accent-danger transition-colors"
                          >
                            &times;
                          </button>
                        )}
                      </div>
                    ))}
                  </div>

                  <div className="flex items-center gap-3">
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={addParlayLeg}
                      disabled={parlayOdds.length >= 10}
                    >
                      + Agregar selección
                    </Button>
                    <button
                      onClick={resetCalculator}
                      className="flex items-center gap-1 text-text-tertiary hover:text-text-secondary transition-colors text-sm"
                    >
                      <RotateCcw className="w-3 h-3" />
                      Reiniciar
                    </button>
                  </div>
                </div>

                {/* Results */}
                <div className="space-y-4">
                  <h3 className="font-semibold text-text-primary flex items-center gap-2">
                    <Percent className="w-5 h-5 text-accent-success" />
                    Resultados
                  </h3>

                  <div className="space-y-3">
                    <div className="p-4 bg-accent-primary/10 rounded-xl border border-accent-primary/20">
                      <p className="text-text-secondary text-sm mb-1">Cuota Combinada</p>
                      <p className="text-3xl font-bold text-accent-primary">
                        {parlay ? parlay.combinedOdds.toFixed(2) : '—'}
                      </p>
                    </div>

                    <div className="p-4 bg-bg-tertiary rounded-xl">
                      <p className="text-text-tertiary text-sm mb-1">Ganancia Potencial</p>
                      <p className="text-2xl font-bold text-accent-success">
                        {money(parlay?.payout)}
                      </p>
                    </div>

                    <div className="p-4 bg-bg-tertiary rounded-xl">
                      <p className="text-text-tertiary text-sm mb-1">Beneficio Neto</p>
                      <p className="text-xl font-bold text-text-primary">
                        {money(parlay?.profit)}
                      </p>
                    </div>

                    <div className="p-3 bg-accent-warning/10 rounded-xl border border-accent-warning/20">
                      <p className="text-xs text-accent-warning">
                        Recuerda: Las combinadas tienen mayor riesgo. Todas las selecciones deben ganar.
                      </p>
                    </div>
                  </div>
                </div>
              </div>
            </>
          )}
        </div>

        {/* Tips Section */}
        <div className="mt-8 grid md:grid-cols-3 gap-4">
          {[
            {
              title: 'Cuotas Decimales',
              description: 'Las cuotas decimales muestran el retorno total incluyendo tu apuesta original.',
              icon: CalculatorIcon,
            },
            {
              title: 'Probabilidad',
              description: 'La probabilidad implícita te dice qué tan probable cree la casa que es el resultado.',
              icon: Percent,
            },
            {
              title: 'Valor Esperado',
              description: 'Busca cuotas donde la probabilidad real sea mayor que la implícita.',
              icon: TrendingUp,
            },
          ].map((tip) => (
            <div
              key={tip.title}
              className="p-4 bg-bg-secondary rounded-xl border border-border"
            >
              <tip.icon className="w-5 h-5 text-accent-primary mb-2" />
              <h4 className="font-medium text-text-primary text-sm mb-1">{tip.title}</h4>
              <p className="text-text-tertiary text-xs">{tip.description}</p>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
